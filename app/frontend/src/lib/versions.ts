// versions.ts — the code on the sheet, and the way back. Every answer of the
// server is a version of its own: first the code written from the notes, then
// one for each wish. What the visitor types belongs to the version it is typed
// into, so nothing that comes later can take it away.
//
// Pure on purpose: conversion.ts says when a version comes, keep.ts keeps them
// over a reload, and test/versions.test.ts pins the rules down.

export interface Version {
  /** What led to it, in the visitor's words: the wish. Empty for the first one. */
  name: string;
  /** As it came. */
  code: string;
  /** As the visitor has left it; null when nothing is typed into it. */
  typed: string | null;
}

export interface History {
  /** Never empty. */
  versions: Version[];
  /** The one that lies on the sheet. */
  at: number;
  /** It lies there as it came, although something was typed into it. */
  bare: boolean;
}

/** What Undo and Redo call the things typed into one version. */
export const TYPED = 'your change';

export const begin = (code: string): History => ({ versions: [{ name: '', code, typed: null }], at: 0, bare: false });

const shown = (h: History) => h.versions[h.at];
const showsTyped = (h: History) => shown(h).typed !== null && !h.bare;

/** The text on the sheet. */
export const codeOf = (h: History): string => (showsTyped(h) ? shown(h).typed! : shown(h).code);

/** One step back: first what was typed goes, then the version before comes. */
export function undo(h: History): History {
  if (showsTyped(h)) return { ...h, bare: true };
  return h.at > 0 ? { ...h, at: h.at - 1, bare: false } : h;
}

export function redo(h: History): History {
  if (h.bare) return { ...h, bare: false };
  const next = h.versions[h.at + 1];
  return next ? { ...h, at: h.at + 1, bare: next.typed !== null } : h;
}

/** What Undo would take back; null when there is nothing. */
export const undoes = (h: History): string | null => (showsTyped(h) ? TYPED : h.at > 0 ? shown(h).name : null);
/** What Redo would bring back; null when there is nothing. */
export const redoes = (h: History): string | null => (h.bare ? TYPED : h.versions[h.at + 1]?.name ?? null);

/** The text on the sheet is this now. Nothing but the words of this one version changes. */
export function type(h: History, code: string): History {
  if (code === codeOf(h)) return h;
  // The editor has an undo of its own (Ctrl+Z), and it goes over the border
  // between two versions. Then it is the same as the button.
  const ways = showsTyped(h) ? [redo(h)] : [undo(h), redo(h)];
  for (const way of ways) if (way !== h && codeOf(way) === code) return way;
  const typed = code === shown(h).code ? null : code;
  return { ...h, versions: h.versions.map((v, i) => (i === h.at ? { ...v, typed } : v)), bare: false };
}

/** A new version, made from the text on the sheet. What Redo could have brought back is gone, as everywhere. */
export function add(h: History, name: string, code: string): History {
  if (code === codeOf(h)) return h;
  const before = h.versions.slice(0, h.at + 1);
  if (h.bare) before[h.at] = { ...shown(h), typed: null };
  return { versions: [...before, { name, code, typed: null }], at: before.length, bare: false };
}

/** Only what lies on the sheet, for a device without room for more. */
export const onlyShown = (h: History): History => ({ versions: [shown(h)], at: 0, bare: h.bare });

/** Is this a history? It may come from a page of an older release. */
export function isHistory(x: unknown): x is History {
  const { versions, at, bare } = (x ?? {}) as Partial<History>;
  return Array.isArray(versions) && Number.isInteger(at) && !!versions[at!] && typeof bare === 'boolean'
    && versions.every((v) => typeof v?.name === 'string' && typeof v.code === 'string'
      && (v.typed === null || typeof v.typed === 'string'))
    && !(bare && versions[at!].typed === null);
}
