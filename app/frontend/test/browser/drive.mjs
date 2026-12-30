// drive.mjs NAME steps/FILE.json — drives the real page in a headless Chrome
// over the DevTools protocol, so the claims about a reload and a locked phone
// can be checked instead of believed. See README.md.
//
// Steps (one object each, in order):
//   {size:[w,h,dpr], mobile, url, wait}   open / resize
//   {net:{upload:bytesPerSec}}            throttle the uplink (slow upload)
//   {net:{offline:true}}                  pull the network
//   {media:{"prefers-reduced-motion":"reduce"}}  what the visitor's system asks for
//   {hide:true}                           lock the phone: the page is hidden
//                                         and frozen, its timers stop
//   {show:true, wait}                     unlock it again
//   {signal:"SIGKILL"}                    end the backend that backend.sh has started
//   {fresh:true}                          the same, and it starts again with an empty
//                                         data folder: no answer of an example is kept
//   {limits:"LIMIT_USD_PER_DAY=0"}        the same, and it starts again with this
//                                         setting. Without this step it has no limits
//   {file:"name.mp3", big:true}           choose a file of public/examples/, as a
//                                         visitor chooses one of their own. big: as
//                                         WAV, 5 MB, for the runs with a slow line
//   {microphone:"name.mp3"}               from now on the microphone may be opened, and
//                                         hears this file of public/examples/;
//                                         "silence": nothing; "refused": it may not
//   {close:true}                          close the tab. The next step opens another
//   {tab:"second"}                        go to the tab of this visitor, who has nothing
//                                         to do with the others. The first time it is
//                                         empty and needs {size, url}; "first": back
//   {inject:"file.js"}                    from the next page load on, run this
//                                         file (in inject/) before the page's own
//   {tap:"css selector"}                  a real click
//   {again:true}                          a click where the last one was, on
//                                         whatever is there now (a double tap)
//   {type:"text"}  {key:"Ctrl+Enter"}     text and keys, to whatever has the focus
//   {run:"js"}                            evaluate in the page
//   {until:"js", timeout, label, soft}    poll every 100 ms until truthy
//   {read:"label"}                        write stage/job/upload/text into the log
//   {gpu:"text"}                          the last snippet that reached the fake GPU
//                                         must say this (its line in <out>/gpu.log)
//   {polls:60}                            from now on the fake GPU is asked so often
//                                         before it is done (0: at the next question)
//   {hears:{events:[...]}}                from now on it hears these notes
//                                         ({events:[]}: none; null: its own four)
//   {breaks:"FAILED"}                     from now on it breaks off instead, or runs
//                                         out of time ("TIMED_OUT"; null: it works)
//   {away:true}                           the fake GPU does not answer any more about the
//                                         snippets that it has; what comes later it does
//                                         as always (false: it answers again)
//   {llm:{answer:"...", wait:3000}}       from now on the fake language model answers
//                                         a wish with this, after so many ms;
//                                         {breaks:400}: with this HTTP error instead.
//                                         {damage:1}: its next clean-up changes a note
//                                         and has to be corrected; 2: the second one, too.
//                                         {writes:9000}: a clean-up takes so many ms
//   {asked:"text"}                        the last question to the language model must
//                                         say this (its line in <out>/gpu.log)
//   {reload:true}                         Page.reload, like the visitor's reload
//   {save:"name.jpg"}                     screenshot into <out>/img/
// Everything read, plus every console message, lands in <out>/NAME.json.
//
// Environment: CHROME_BIN (default: google-chrome), OUT_DIR (default: ./out
// next to this file), CHROME_FLAGS (extra flags, space separated), BASE_URL
// (send the steps at another server, e.g. the built files on :4173).
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [, , name, file] = process.argv;
if (!name || !file) {
  console.error('usage: drive.mjs NAME steps/FILE.json');
  process.exit(2);
}
const here = new URL('.', import.meta.url).pathname;
const out = resolve(process.env.OUT_DIR ?? join(here, 'out'));
mkdirSync(join(out, 'img'), { recursive: true });
const profile = join(out, 'profile');
mkdirSync(profile, { recursive: true });
// BASE_URL sends the same steps at another server, e.g. the built files on
// :4173 instead of the dev server on :5173.
const pageUrl = (u) => {
  if (!u || !process.env.BASE_URL) return u;
  const want = new URL(u);
  return new URL(want.pathname + want.search, process.env.BASE_URL).href;
};

const SNAPSHOT = `(() => {
  const m = document.querySelector('main');
  return {
    t: Date.now(),
    stage: m?.dataset.stage ?? null,
    job: m?.dataset.job || null,
    upload: m?.dataset.upload || null,
    restored: m?.dataset.restored ?? null,
    visibility: document.visibilityState,
    // more than 0: the page is wider than the screen and scrolls sideways
    tooWide: Math.round(document.documentElement.scrollWidth - visualViewport.width * visualViewport.scale),
    text: document.body.innerText.split('\\n').map(s => s.trim()).filter(Boolean).slice(0, 8),
  };
})()`;

const chrome = spawn(process.env.CHROME_BIN ?? 'google-chrome', [
  '--headless=new', '--password-store=basic', '--use-angle=swiftshader', '--use-gl=angle',
  '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio',
  '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--disable-component-update',
  '--disable-background-networking', '--disk-cache-size=20000000', '--remote-debugging-port=0',
  // a microphone of the browser's own: whenever it is opened, it plays what the file holds then
  '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${join(out, 'microphone.wav')}`,
  `--user-data-dir=${profile}`,
  ...(process.env.CHROME_FLAGS ?? '').split(' ').filter(Boolean),
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const ws = await new Promise((ok) => {
  let s = '';
  chrome.stderr.on('data', (d) => {
    s += d;
    const m = s.match(/ws:\/\/\S+/);
    if (m) ok(new WebSocket(m[0]));
  });
});
if (ws.readyState !== 1) {
  await new Promise((r, no) => {
    ws.addEventListener('open', r);
    ws.addEventListener('error', (e) => no(new Error('ws ' + e.message)));
  });
}

let id = 0;
const waiting = new Map();
const logs = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id) {
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  } else if (m.method === 'Runtime.exceptionThrown') {
    logs.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
  } else if (m.method === 'Runtime.consoleAPICalled') {
    logs.push(m.params.type + ' ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  } else if (m.method === 'Log.entryAdded') {
    logs.push('log ' + m.params.entry.level + ' ' + m.params.entry.text);
  }
});
const send = (method, params = {}, sessionId) => new Promise((r) => {
  waiting.set(++id, r);
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});

let targetId;
let sessionId;
const S = (m, p) => send(m, p, sessionId);
async function openTab(visitor) {
  ({ result: { targetId } } = await send('Target.createTarget', { url: 'about:blank', ...visitor }));
  ({ result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true }));
  await S('Page.enable');
  await S('Runtime.enable');
  await S('Log.enable');
  await S('Network.enable');
  await S('Network.setCacheDisabled', { cacheDisabled: true });
}
await openTab();
// A second tab is what makes the first one hidden: activating this one is how a
// browser behaves when the visitor switches away or the phone locks. Creating
// it brings it to the front, so the page under test is activated again right
// away — a hidden tab throttles timers and never decodes its audio.
const { result: { targetId: otherTab } } = await send('Target.createTarget', { url: 'about:blank' });
await send('Target.activateTarget', { targetId });
const tabs = new Map();
let tab = 'first';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = async (expression) => {
  const r = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description ?? 'threw' };
  return { value: r.result?.result?.value };
};

// What the fake GPU answers, in files that it reads before every answer. A run
// starts and ends without them, so no run inherits the notes of the last one.
const gpu = (file, text) => (text === null ? rmSync(join(out, file), { force: true }) : writeFileSync(join(out, file), text));
const plainGpu = () => ['gpu_notes.json', 'gpu_breaks', 'gpu_away', 'llm.json', 'limits'].forEach((file) => gpu(file, null));
plainGpu();
let limited = false;
/** backend.sh starts it again. */
const endBackend = (signal) => process.kill(Number(readFileSync(join(out, 'backend.pid'), 'utf8')), signal);

const report = { name, startedAt: new Date().toISOString(), reads: [], steps: [], console: [] };
let first = true;
let place = null; // of the last tap
const click = async ([x, y]) => {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await S('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
};
/** "Ctrl+Enter", "Backspace", "Ctrl+." */
const press = async (keys) => {
  const parts = keys.split('+');
  const key = parts.pop();
  const [code, number] = {
    Enter: ['Enter', 13], Escape: ['Escape', 27], Backspace: ['Backspace', 8], '.': ['Period', 190],
    PageUp: ['PageUp', 33], End: ['End', 35], Tab: ['Tab', 9], ' ': ['Space', 32],
    ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40],
  }[key] ?? [`Key${key.toUpperCase()}`, key.toUpperCase().charCodeAt(0)];
  const modifiers = (parts.includes('Alt') ? 1 : 0) + (parts.includes('Ctrl') ? 2 : 0) + (parts.includes('Shift') ? 8 : 0);
  const about = { key, code, windowsVirtualKeyCode: number, modifiers };
  // only a key that writes something sends a form
  if (key === 'Enter' && !modifiers) await S('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...about });
  else await S('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...about });
  await S('Input.dispatchKeyEvent', { type: 'keyUp', ...about });
};
try {
  for (const step of JSON.parse(readFileSync(file, 'utf8'))) {
    if (step.fresh) {
      endBackend('SIGKILL');
      rmSync(join(out, 'data'), { recursive: true, force: true });
      report.steps.push('the backend starts again with an empty data folder');
    }
    if (step.limits) {
      gpu('limits', step.limits);
      limited = true;
      endBackend('SIGTERM');
      report.steps.push(`the backend starts again with ${step.limits}`);
    }
    if (step.size) {
      await S('Emulation.setDeviceMetricsOverride', {
        width: step.size[0], height: step.size[1], deviceScaleFactor: step.size[2] ?? 1, mobile: !!step.mobile,
      });
    }
    if (step.microphone) {
      const sound = join(out, 'microphone.wav');
      const input = step.microphone.endsWith('.mp3')
        ? ['-i', resolve(here, '../../public/examples', step.microphone)]
        : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono'];
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...input, '-t', '30', '-ac', '1', '-ar', '48000', sound]);
      const setting = step.microphone === 'refused' ? 'denied' : 'granted';
      const origin = new URL(process.env.BASE_URL ?? 'http://localhost:5173').origin;
      await send('Browser.setPermission', { permission: { name: 'microphone' }, setting, origin });
      report.steps.push(`the microphone: ${step.microphone}`);
    }
    if (step.close) {
      await send('Target.closeTarget', { targetId });
      await openTab();
      await send('Target.activateTarget', { targetId });
      report.steps.push('the tab is closed, and there is a new one');
    }
    if (step.tab) {
      tabs.set(tab, { targetId, sessionId });
      tab = step.tab;
      if (tabs.has(tab)) ({ targetId, sessionId } = tabs.get(tab));
      else await openTab((await send('Target.createBrowserContext')).result);
      await send('Target.activateTarget', { targetId });
      report.steps.push(`the ${tab} visitor`);
    }
    if (step.inject) {
      await S('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(here, 'inject', step.inject), 'utf8') });
      report.steps.push(`inject ${step.inject}`);
    }
    if (step.net) {
      await S('Network.emulateNetworkConditions', {
        offline: !!step.net.offline, latency: step.net.latency ?? 20,
        downloadThroughput: step.net.download ?? -1, uploadThroughput: step.net.upload ?? -1,
      });
      report.steps.push(`network: ${step.net.offline ? 'OFFLINE' : 'online'}, upload ${step.net.upload ?? 'free'} B/s`);
    }
    if (step.media) {
      const features = Object.entries(step.media).map(([name, value]) => ({ name, value }));
      await S('Emulation.setEmulatedMedia', { features });
      report.steps.push(`the system says ${features.map((f) => `${f.name}: ${f.value}`).join(', ')}`);
    }
    if (first || step.url) {
      await S('Page.navigate', { url: pageUrl(step.url) });
      first = false;
      await pause(step.wait ?? 1500);
      report.steps.push(`open ${pageUrl(step.url)}`);
    }
    if (step.hide) {
      // Hidden first (the other tab comes to the front), then frozen: that is
      // the order a browser uses, and frozen is what stops the page's timers.
      // The state is read before freezing — a frozen page runs no script.
      await send('Target.activateTarget', { targetId: otherTab });
      const seen = (await evaluate('document.visibilityState')).value;
      await S('Page.setWebLifecycleState', { state: 'frozen' });
      report.steps.push(`HIDDEN+FROZEN (visibilityState=${seen})`);
    }
    if (step.show) {
      await S('Page.setWebLifecycleState', { state: 'active' });
      await send('Target.activateTarget', { targetId });
      await pause(step.wait ?? 500);
      report.steps.push(`SHOWN (visibilityState=${(await evaluate('document.visibilityState')).value})`);
    }
    if (step.signal) {
      endBackend(step.signal);
      report.steps.push(`${step.signal} to the backend`);
    }
    if (step.file) {
      const { result: { root } } = await S('DOM.getDocument');
      const { result: { nodeId } } = await S('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
      if (!nodeId) throw new Error('there is no place for a file on this page');
      const mp3 = resolve(here, '../../public/examples', step.file);
      const wav = join(out, step.file.replace(/\.\w+$/, '.wav'));
      if (step.big) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp3, wav]);
      await S('DOM.setFileInputFiles', { nodeId, files: [step.big ? wav : mp3] });
      report.steps.push(`choose the file ${step.big ? wav : mp3}`.replace(here, ''));
    }
    if (step.run) {
      const r = await evaluate(step.run);
      report.steps.push(`run ${step.run.slice(0, 60)} -> ${JSON.stringify(r.value ?? r.error)}`);
    }
    if ('polls' in step) {
      gpu('gpu_polls', String(step.polls));
      report.steps.push(`the GPU is done after ${step.polls} questions`);
    }
    if ('hears' in step) {
      gpu('gpu_notes.json', step.hears && JSON.stringify(step.hears));
      report.steps.push(`the GPU hears ${step.hears ? `${step.hears.events.length} notes` : 'its own four notes'}`);
    }
    if ('breaks' in step) {
      gpu('gpu_breaks', step.breaks);
      report.steps.push(`the GPU ${step.breaks ? `breaks off: ${step.breaks}` : 'works again'}`);
    }
    if ('away' in step) {
      gpu('gpu_away', step.away ? 'away' : null);
      report.steps.push(`the GPU ${step.away ? 'does not answer about what it has' : 'answers again'}`);
    }
    if ('llm' in step) {
      gpu('llm.json', step.llm && JSON.stringify(step.llm));
      report.steps.push(`the language model ${step.llm?.breaks ? `breaks off: ${step.llm.breaks}` : 'has its next answer'}`);
    }
    if (step.reload) {
      report.steps.push('RELOAD');
      await S('Page.reload', { ignoreCache: false });
      await pause(step.wait ?? 1200);
    }
    if (step.tap) {
      const where = await evaluate(
        `(()=>{const e=document.querySelector(${JSON.stringify(step.tap)});if(!e?.checkVisibility())return null;const b=e.getBoundingClientRect(),v=visualViewport;return [b.left+b.width/2-v.offsetLeft,b.top+b.height/2-v.offsetTop]})()`,
      );
      if (!where.value) throw new Error(`nothing to tap for ${step.tap}`);
      place = where.value;
      await click(place);
      report.steps.push(`tap ${step.tap}`);
    }
    if (step.again) {
      const hit = await evaluate(`document.elementFromPoint(${place[0]}, ${place[1]})?.closest('button')?.textContent.trim() ?? 'no button'`);
      await click(place);
      report.steps.push(`tap the same place again -> ${hit.value ?? hit.error}`);
    }
    if (step.type) {
      await S('Input.insertText', { text: step.type });
      report.steps.push(`type ${step.type}`);
    }
    if (step.key) {
      await press(step.key);
      report.steps.push(`key ${step.key}`);
    }
    if (step.until) {
      const deadline = Date.now() + (step.timeout ?? 30_000);
      let ok = false;
      let last = null;
      while (Date.now() < deadline) {
        const r = await evaluate(step.until);
        last = r.value ?? r.error;
        if (r.value) { ok = true; break; }
        await pause(100);
      }
      report.steps.push(`until ${step.label ?? step.until}: ${ok ? 'reached' : `TIMEOUT (last: ${JSON.stringify(last)})`}`);
      if (!ok && !step.soft) throw new Error(`timeout waiting for ${step.label ?? step.until}`);
    }
    if (step.wait && !step.url && !step.reload && !step.show) await pause(step.wait);
    if (step.read) {
      const snap = await evaluate(SNAPSHOT);
      report.reads.push({ label: step.read, ...(snap.value ?? { error: snap.error }) });
      console.log(step.read, JSON.stringify(snap.value));
    }
    if (step.gpu) {
      const got = readFileSync(join(out, 'gpu.log'), 'utf8').split('\n').filter((l) => l.includes(' run -> ')).pop();
      report.steps.push(`the GPU got: ${got?.split(' run -> ')[1] ?? 'nothing'}`);
      if (!got?.includes(step.gpu)) throw new Error(`the last snippet at the GPU should say "${step.gpu}"`);
    }
    if (step.asked) {
      const got = readFileSync(join(out, 'gpu.log'), 'utf8').split('\n').filter((l) => l.includes(' language model: ')).pop();
      report.steps.push(`the language model was asked: ${got?.split(' language model: ')[1] ?? 'nothing'}`);
      if (!got?.includes(step.asked)) throw new Error(`the last question to the language model should say "${step.asked}"`);
    }
    if (step.save) {
      const r = await S('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
      writeFileSync(join(out, 'img', step.save), Buffer.from(r.result.data, 'base64'));
      report.steps.push(`picture img/${step.save}`);
    }
  }
  report.ok = true;
} catch (e) {
  report.ok = false;
  report.error = String(e.message);
  console.log('FAILED', e.message);
  // what the page shows now says more than the step that was not reached
  const { value } = await evaluate(SNAPSHOT);
  report.reads.push({ label: 'failed', ...value });
  console.log('failed', JSON.stringify(value));
  const r = await S('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
  if (r.result?.data) writeFileSync(join(out, 'img', `${name}-failed.jpg`), Buffer.from(r.result.data, 'base64'));
} finally {
  plainGpu();
  if (limited) endBackend('SIGTERM'); // the next run has none
  report.console = [...new Set(logs)].slice(0, 40);
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(out, `${name}.json`), JSON.stringify(report, null, 2));
  await send('Browser.close');
  setTimeout(() => { chrome.kill(); process.exit(report.ok ? 0 : 1); }, 500);
}
