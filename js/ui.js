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
  fn(el, event)?.catch?.((err) => onProblem(err));
  return true;
}
// What to do when an action fails and didn't deal with it itself.
let onProblem = console.error;
export const setOnProblem = (fn) => {
  onProblem = fn;
};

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
let toastFocus = false;
const toastEl = () => document.getElementById('toast');
// Takes the message away, and what it said with it once it has faded.
function hideToast() {
  toastEl().classList.remove('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(clearToast, 300);
}
export function clearToast() {
  clearTimeout(toastTimer);
  toastHover = toastFocus = false;
  toastEl().classList.remove('show', 'has-action');
  toastEl().replaceChildren();
}
function toastFor(ms) {
  clearTimeout(toastTimer);
  if (!toastHover && !toastFocus) toastTimer = setTimeout(hideToast, ms);
}

// A phone's keyboard covers the bottom of the page. How much, so the message can sit above it.
const seen = window.visualViewport;
function overKeyboard() {
  const covered = seen && seen.scale < 1.05
    ? Math.max(window.innerHeight, document.documentElement.clientHeight) - seen.height - seen.offsetTop : 0;
  toastEl()?.style.setProperty('--keyboard', `${covered > 120 ? Math.round(covered) : 0}px`);
}
seen?.addEventListener('resize', overKeyboard);
seen?.addEventListener('scroll', overKeyboard);

export function toast(message, action = null) {
  const el = toastEl();
  overKeyboard();
  if (!el.dataset.wired) {
    el.dataset.wired = '1';
    // It stays while the pointer or the keyboard is on it.
    const shown = () => el.classList.contains('show');
    el.addEventListener('pointerenter', () => { if (shown()) { toastHover = true; clearTimeout(toastTimer); } });
    el.addEventListener('pointerleave', () => { toastHover = false; if (shown()) toastFor(2000); });
    el.addEventListener('focusin', (e) => { if (shown() && e.target.matches(':focus-visible')) { toastFocus = true; clearTimeout(toastTimer); } });
    el.addEventListener('focusout', () => { if (toastFocus) { toastFocus = false; if (shown()) toastFor(2000); } });
  }
  const text = document.createElement('span');
  text.textContent = message;
  toastFocus = false; // the button it was on is gone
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

// Unsaved changes: the dialog's fields as they were once it was set up, to compare against.
// Fields inside [data-no-draft] (a search box, say) don't count.
let clean = null;
const fieldState = (d) =>
  [...d.querySelectorAll('input, select, textarea')]
    .filter((e) => !e.closest('[data-no-draft], .discard-bar'))
    .map((e) => (/checkbox|radio/.test(e.type) ? e.checked : e.value))
    .join('\u0001');
export const markClean = () => { clean = fieldState(dialog()); };
export const isDirty = () => dialog().open && clean != null && fieldState(dialog()) !== clean;

// How tall the footer is, for the styles: what you tab to stops above it, not behind it. The question
// about unsaved changes covers the footer, so while it's there it counts too.
function measureFooter() {
  const heights = [...dialog().querySelectorAll('.editor-actions, .discard-bar')].map((el) => el.offsetHeight);
  dialog().style.setProperty('--footer', `${Math.max(0, ...heights)}px`);
}
const footer = new ResizeObserver(measureFooter);
function watchFooter() {
  footer.disconnect();
  measureFooter(); // now, since a field can get the focus before the observer has run
  const el = dialog().querySelector('.editor-actions');
  if (el) footer.observe(el);
}

export function openDialog(html) {
  const d = dialog();
  d.innerHTML = html;
  // Browsers keep what's typed in open forms, unencrypted, to bring back after a crash. Not here.
  d.querySelectorAll('form').forEach((f) => f.setAttribute('autocomplete', 'off'));
  clean = null;
  // What went wrong shows in the footer, which stays in view however long the form is.
  const line = d.querySelector('.form-error') || document.createElement('p');
  line.className = 'form-error';
  line.setAttribute('role', 'alert');
  d.querySelector('.editor-actions')?.prepend(line);
  if (!d.open) d.showModal();
  watchFooter();
  d.querySelector('[autofocus]')?.focus();
  // The caller fills in and wires the dialog right after this; take the clean copy once it has.
  queueMicrotask(() => { if (d.open) markClean(); });
  return d;
}

export function closeDialog() {
  const d = dialog();
  if (d.open) d.close();
  d.innerHTML = '';
  clean = null;
  watchFooter();
}

// Closing without saving: straight away if nothing changed, otherwise ask first.
export function requestClose() {
  const d = dialog();
  if (!d.open) return;
  if (!isDirty()) return closeDialog();
  let bar = d.querySelector('.discard-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'discard-bar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Unsaved changes');
    bar.innerHTML = `<p role="alert">Discard your changes?</p>
      <button type="button" class="btn" data-role="keep">Keep editing</button>
      <button type="button" class="btn danger" data-role="discard">Discard</button>`;
    bar.querySelector('[data-role="keep"]').addEventListener('click', keepEditing);
    bar.querySelector('[data-role="discard"]').addEventListener('click', closeDialog);
    d.append(bar);
    footer.observe(bar);
  }
  bar.querySelector('[data-role="keep"]').focus();
}

// The X asks first if something changed; Cancel and Done say what they do, so they just close.
export const closeFor = (button) => (button.getAttribute('aria-label') === 'Close' ? requestClose : closeDialog);

export function keepEditing() {
  const d = dialog();
  d.querySelector('.discard-bar')?.remove();
  d.querySelector('.title-input, input, select, textarea')?.focus({ preventScroll: true });
}

// Locking while something is half typed: set the dialog aside, off screen and never stored,
// and put it back once Bearings is unlocked again.
let parked = null;
export function parkDialog() {
  const d = dialog();
  if (!isDirty() || d.querySelector('input[type="password"], form[data-form^="set-"]:not([data-form="set-breaks"], [data-form="set-alerts-on"])')) return false;
  d.querySelector('.discard-bar')?.remove();
  parked = { nodes: [...d.childNodes], clean };
  d.replaceChildren();
  return true;
}
export function unparkDialog() {
  if (!parked) return false;
  const d = dialog();
  d.replaceChildren(...parked.nodes);
  clean = parked.clean;
  parked = null;
  if (!d.open) d.showModal();
  watchFooter();
  d.querySelector('.title-input, input, select, textarea')?.focus({ preventScroll: true });
  return true;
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
  if (!el) return;
  el.textContent = message;
  if (message) el.scrollIntoView({ block: 'nearest' }); // on very short screens the footer scrolls with the form
}

// A delete button's second label is longer than its first. Room for it is kept from the start, so
// the buttons never move between the two clicks, and the second can't land on another one.
export function roomFor(button, label) {
  const now = button.textContent;
  button.textContent = label;
  button.style.minWidth = `${Math.ceil(button.getBoundingClientRect().width)}px`;
  button.style.justifyContent = 'flex-start';
  button.textContent = now;
  measureFooter(); // it can take two rows now
}

// Says why something didn't work: in the open dialog, or as a message. Once, however far the error goes.
export function sayProblem(err) {
  if (err?.said) return;
  if (err instanceof Error || err instanceof DOMException) err.said = true;
  if (dialog().open && dialog().querySelector('.form-error')) setError(dialog(), errorText(err));
  else toast(errorText(err));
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
