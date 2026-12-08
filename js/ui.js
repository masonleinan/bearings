// Small shared UI helpers: escaping, click actions, redraw, focus, toast, dialog.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

// Elements with data-action="name" run the handler registered under that name.
const handlers = {};
export function onAction(name, fn) {
  handlers[name] = fn;
}
export function runAction(name, el, event) {
  const fn = handlers[name];
  if (!fn) return false;
  fn(el, event);
  return true;
}

let renderer = null;
export const setRenderer = (fn) => {
  renderer = fn;
};
export const rerender = () => renderer?.();

let pendingFocus = null;
export const focusAfterRender = (id) => {
  pendingFocus = id;
};
export function takePendingFocus() {
  const id = pendingFocus;
  pendingFocus = null;
  return id;
}

let toastTimer = 0;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

export const dialog = () => document.getElementById('dlg');

export function openDialog(html) {
  const d = dialog();
  d.innerHTML = html;
  if (!d.open) d.showModal();
  return d;
}

export function closeDialog() {
  const d = dialog();
  if (d.open) d.close();
  d.innerHTML = '';
}

export const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
