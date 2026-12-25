// uploads.mjs — the uploaded songs a session can cut snippets from (A8).
//
// The full track is uploaded once, on file select; every selection afterwards
// is just {start, end} against a stored file. Files live on disk (they are
// far too big to hold in memory across a session) under a directory this
// process owns, and are swept on a TTL. With a store (store.mjs) the list is on
// the disk as well, and both outlive a restart.
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { probeAudio } from './lib/audio.mjs';
import { NO_STORE } from './store.mjs';

/** The names save() gives. Nothing else in the folder is ours to delete. */
const OUR_FILE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.[a-z0-9]{1,5})?$/;

export class UploadStore {
  #dir;
  #store;
  #entries = new Map();

  constructor({ config, store = NO_STORE, log }) {
    this.config = config;
    this.log = log;
    this.#store = store;
    this.#dir = config.uploads.dir ?? store.uploadDir ?? join(tmpdir(), 'restrudel-uploads');
    this.sweeper = setInterval(() => this.sweep(), 5 * 60_000);
    this.sweeper.unref?.();
  }

  /**
   * After a restart: the songs of before are there again, for the rest of their
   * hour. The list and the folder then say the same: a file that is not on the
   * list was on its way when the server died, and an entry without its file is of
   * no use. In one go, before the first request: an upload that is just being
   * saved is a file that is not on the list yet.
   */
  resume() {
    if (!this.#store.onDisk) return;
    let files = [];
    try {
      files = readdirSync(this.#dir).filter((name) => OUR_FILE.test(name));
    } catch { /* nothing was ever uploaded */ }
    for (const entry of this.#store.takeKept('uploads')) {
      if (files.includes(entry.file)) this.#entries.set(entry.id, { ...entry, path: join(this.#dir, entry.file) });
      else this.#store.deleteUpload(entry.id);
    }
    const listed = new Set([...this.#entries.values()].map((e) => e.file));
    for (const name of files) if (!listed.has(name)) rmSync(join(this.#dir, name), { force: true });
    this.sweep();
  }

  get count() {
    return this.#entries.size;
  }

  /** Bytes on disk, all uploads together. */
  get bytes() {
    return [...this.#entries.values()].reduce((sum, e) => sum + e.bytes, 0);
  }

  /**
   * Persist an uploaded track and probe it.
   * @throws {{code: 'payload_too_large'|'unsupported_media'}}
   */
  async save(buffer, { filename } = {}) {
    if (buffer.length > this.config.uploads.maxBytes) {
      throw Object.assign(
        new Error(`upload exceeds ${Math.round(this.config.uploads.maxBytes / 1e6)} MB`),
        { code: 'payload_too_large' },
      );
    }
    await mkdir(this.#dir, { recursive: true });
    const id = randomUUID();
    // Keep the extension: ffmpeg sniffs content, but a sane name helps logs.
    const ext = (filename?.match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? '').toLowerCase();
    const file = `${id}${ext}`;
    const path = join(this.#dir, file);
    await writeFile(path, buffer);

    let probe;
    try {
      probe = await probeAudio(path, { ffprobeBin: this.config.uploads.ffprobeBin });
    } catch (e) {
      await rm(path, { force: true }); // don't keep bytes we cannot use
      throw e;
    }

    const entry = {
      id,
      file,
      path,
      filename: filename ?? null,
      bytes: buffer.length,
      durationSec: probe.durationSec,
      probe,
      lastUsedAt: Date.now(),
    };
    this.#entries.set(id, entry);
    this.#store.saveUpload(entry);
    this.log?.info(`upload ${id} stored (${(buffer.length / 1e6).toFixed(1)} MB, ${probe.durationSec.toFixed(1)} s, ${probe.codec})`);
    return entry;
  }

  /** The song, or null: expired, never here, or its file is gone. The page then sends it again. */
  get(id) {
    const entry = this.#entries.get(id);
    if (!entry) return null;
    if (!existsSync(entry.path)) {
      this.log?.warn(`the file of upload ${id} is gone`);
      this.delete(id).catch(() => {});
      return null;
    }
    entry.lastUsedAt = Date.now();
    this.#store.saveUpload(entry);
    return entry;
  }

  async delete(id) {
    const entry = this.#entries.get(id);
    if (!entry) return;
    this.#entries.delete(id);
    this.#store.deleteUpload(id);
    await rm(entry.path, { force: true });
  }

  /** Drop uploads untouched for longer than the TTL. */
  sweep() {
    const now = Date.now();
    for (const [id, entry] of this.#entries) {
      if (now - entry.lastUsedAt > this.config.uploads.ttlMs) {
        this.delete(id).catch(() => {});
        this.log?.info(`upload ${id} expired`);
      }
    }
  }

  /** The server stops. Without a list on the disk nobody would find the songs again, so they go. */
  async close() {
    clearInterval(this.sweeper);
    if (this.#store.onDisk) return;
    // Use the stored paths: a file is `<id><ext>`, not `<id>`.
    const paths = [...this.#entries.values()].map((e) => e.path);
    this.#entries.clear();
    await Promise.all(paths.map((p) => rm(p, { force: true }).catch(() => {})));
    await rm(this.#dir, { recursive: true, force: true }).catch(() => {});
  }
}
