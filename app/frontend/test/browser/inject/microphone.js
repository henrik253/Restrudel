// For the runs in which the page listens: how often it has asked for the microphone, and how many tracks are open. Both
// are what the browser itself says, not what the page believes. The numbers are also kept outside of the tab, so that
// they can be read when it is closed.
{
  // in a block: `note` and `stop` are also names of Strudel's own functions, which its code finds in the window
  const { mediaDevices } = navigator; // without https there is none
  const ask = mediaDevices?.getUserMedia.bind(mediaDevices);
  const { stop } = MediaStreamTrack.prototype;
  let since = 0;
  const mic = {
    asked: 0,
    tracks: [],
    open: () => mic.tracks.filter((track) => track.readyState === 'live').length,
    /** So many seconds was it open the last time. */
    seconds: null,
    /** What the tab before this one has left behind. */
    before: () => JSON.parse(localStorage.getItem('mic')),
    /** What the step says: its state, and its words. */
    step: () => document.querySelector('.hear').dataset.state,
    says: () => [...document.querySelectorAll('#near, #deaf')].find((e) => !e.hidden).innerText.trim(),
  };
  const note = () =>
    localStorage.setItem('mic', JSON.stringify({ asked: mic.asked, tracks: mic.tracks.length, open: mic.open(), hidden: document.hidden }));
  if (ask)
    mediaDevices.getUserMedia = async (what) => {
      mic.asked++;
      mic.wants = JSON.stringify(what);
      const stream = await ask(what);
      mic.tracks.push(...stream.getTracks());
      since = performance.now();
      note();
      return stream;
    };
  MediaStreamTrack.prototype.stop = function shut() {
    stop.call(this);
    mic.seconds = (performance.now() - since) / 1000;
    note();
  };
  window.mic = mic;
}
