// The server has forgotten the song (it was restarted): the first conversion
// asks for an upload that it does not know.
{
  const Real = window.WebSocket;
  let lost = false;
  window.WebSocket = class extends Real {
    send(data) {
      const msg = typeof data === 'string' ? JSON.parse(data) : null;
      if (msg?.type !== 'job.create' || lost) return super.send(data);
      lost = true;
      super.send(JSON.stringify({ ...msg, uploadId: 'forgotten' }));
    }
  };
}
