// The page Google sends you back to after signing in (oauth.html). It hands Google's answer to
// Bearings in the other window, wipes it from this page's address, and closes.

const hash = location.hash.slice(1) || location.search.slice(1);
history.replaceState(null, '', location.pathname);
if (hash) {
  const ch = new BroadcastChannel('bearings-google');
  ch.postMessage({ hash });
  ch.close();
  setTimeout(() => window.close(), 300);
} else {
  document.getElementById('msg').textContent = 'Nothing to do here. You can close this window.';
}
