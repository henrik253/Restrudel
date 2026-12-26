// The connection to the library breaks off: no address that fits to `lost` is reached. null: everything is there again.
// sessionStorage.lost says it for the next time the page is loaded.
window.lost = sessionStorage.lost ? new RegExp(sessionStorage.lost) : null;
const reach = window.fetch;
window.fetch = (address, ...rest) =>
  window.lost?.test(address) ? Promise.reject(new TypeError('Failed to fetch')) : reach(address, ...rest);
