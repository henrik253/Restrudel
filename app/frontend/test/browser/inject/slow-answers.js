// A slow line: everything the server says arrives 900 ms later. That opens the
// moment between a tap and its answer, which is over in 5 ms on one machine.
{
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    set onmessage(handler) {
      super.onmessage = (event) => setTimeout(() => handler(event), 900);
    }
  };
}
