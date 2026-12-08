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

// A short message at the bottom. action: { label, run } adds a button, like Undo, and keeps the
// message up longer; it stays while the pointer is over it.
let toastTimer = 0;
let toastHover = false;
const toastEl = () => document.getElementById('toast');
const hideToast = () => toastEl().classList.remove('show');
function toastFor(ms) {
  clearTimeout(toastTimer);
  if (!toastHover) toastTimer = setTimeout(hideToast, ms);
}

export function toast(message, action = null) {
  const el = toastEl();
  if (!el.dataset.wired) {
    el.dataset.wired = '1';
    el.addEventListener('pointerenter', () => { toastHover = true; clearTimeout(toastTimer); });
    el.addEventListener('pointerleave', () => { toastHover = false; toastFor(2000); });
  }
  const text = document.createElement('span');
  text.textContent = message;
  el.replaceChildren(text);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-act';
    b.textContent = action.label;
    b.addEventListener('click', () => {
      hideToast();
      action.run();
    });
    el.append(b);
  }
  el.classList.toggle('has-action', !!action);
  el.classList.add('show');
  toastFor(action ? 6000 : 3200);
}

export const dialog = () => document.getElementById('dlg');

export function openDialog(html) {
  const d = dialog();
  d.innerHTML = html;
  if (!d.open) d.showModal();
  d.querySelector('[autofocus]')?.focus();
  return d;
}

export function closeDialog() {
  const d = dialog();
  if (d.open) d.close();
  d.innerHTML = '';
}

export const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);

// Hands a file to the person: the share sheet on iPhone (Save to Files), a download elsewhere.
export async function saveFile(name, text, type = 'application/json') {
  const file = new File([text], name, { type });
  if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (err) {
      if (err?.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}

export function readFile(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}

export const errorText = (err) => (err?.plain ? err.message : `Something went wrong: ${err?.message || err}`);

export function setError(root, message) {
  const el = root.querySelector('.form-error');
  if (el) el.textContent = message;
}

// Runs a slow step with its button showing progress, and shows a readable error if it fails.
export async function busy(form, label, work) {
  const button = form.querySelector('[type="submit"]') || form.querySelector('.btn.primary');
  const before = button?.innerHTML;
  if (button) {
    button.disabled = true;
    button.textContent = label;
  }
  setError(form, '');
  try {
    await work();
    return true;
  } catch (err) {
    setError(form, errorText(err));
    if (button) {
      button.disabled = false;
      button.innerHTML = before;
    }
    return false;
  }
}
