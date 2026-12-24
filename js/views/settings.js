// Settings: overlap warnings, locking, the passphrase and recovery key, sync, backups, privacy,
// and erasing this device.

import {
  state, lockEverywhere, checkPassphrase, saveSettings, deviceUnlockOn, turnOnDeviceUnlock, turnOffDeviceUnlock,
  changePassphrase, newRecoveryKey, makeBackup, readBackup, restoreBackup, keyTimes, behind,
} from '../store.js';
import { deviceName, deviceUnlockPossible, newResetCode } from '../crypto.js';
import { esc, onAction, openDialog, closeDialog, closeFor, toast, saveFile, readFile, errorText, busy, setError, rerender } from '../ui.js';
import { icon } from '../icons.js';
import { fmtLong, toKey, todayKey, diffDays } from '../dates.js';
import { MIN_PASSPHRASE, newPassphraseError, recoveryKeyBlock, eraseHere } from './lock.js';
import { damagedNote } from './damaged.js';
import { keyNewsNote } from './keynews.js';
import * as sync from '../sync.js';
import * as google from '../google.js';
import { cleanDomain } from '../alerts.js';
import { cleanLabel } from '../school.js';
import { parseSchoolDays, schoolDaysText, goodBreaks, breaksOnTop } from '../holidays.js';
import * as notify from '../notify.js';
import { updateLine } from '../update.js';
import { changedHere } from '../merge.js';

const LOCK_AFTER = [1, 5, 15, 30, 60];
const minutesLabel = (m) => (m === 60 ? '1 hour' : m === 1 ? '1 minute' : `${m} minutes`);

let devicePossible = false;
deviceUnlockPossible().then((ok) => { devicePossible = ok; });

const row = (title, text, control) => `<li class="set-row">
    <div class="set-text"><b>${title}</b><p>${text}</p></div>
    <div class="set-control">${control}</div>
  </li>`;

function backupLine() {
  const at = state.settings.lastBackupAt;
  if (!at) {
    return sync.status().on
      ? `<p class="set-note is-warn">You haven't made a backup yet. Sync copies every change to your other devices, mistakes included, so a backup is still the way to go back.</p>`
      : `<p class="set-note is-warn">You haven't made a backup yet. Bearings keeps your data only on this device, so a backup is the only other copy.</p>`;
  }
  const key = toKey(new Date(at));
  const days = diffDays(key, todayKey());
  const when = days === 0 ? 'today' : days === 1 ? 'yesterday' : `on ${fmtLong(key)}`;
  const { pass, recovery } = keyTimes();
  const changed = [pass > at && 'passphrase', recovery > at && 'recovery key'].filter(Boolean).join(' and ');
  if (changed) return `<p class="set-note is-warn">Your last backup was ${when}, before your ${changed} changed. It still opens with the old ${changed.includes(' and ') ? 'ones' : 'one'}, so make a fresh backup.</p>`;
  return `<p class="set-note ${days > 14 ? 'is-warn' : ''}">Your last backup was ${when}.${days > 14 ? ' Make a fresh one so it has your recent changes.' : ''}</p>`;
}

function syncBlock() {
  if (!sync.available()) return '';
  const { on, problem, refused } = sync.status();
  return `<section class="block">
      <h2>Sync</h2>
      <p class="set-note ${problem || refused.length ? 'is-warn' : ''}" id="sync-state">${esc(sync.describe())}</p>
      <ul class="set-list">
        ${on
          ? `${row('Sync now', 'Bearings syncs on its own. This checks for changes right away.',
              `<button class="btn" data-action="set-sync-now">Sync now</button>`)}
            ${row('Link a device', 'Shows a code to type into Bearings on your phone or another computer, so it gets everything that is here.',
              `<button class="btn primary" data-action="set-sync-link">Link a device</button>`)}
            ${row('Turn off sync', 'This device stops syncing. Nothing is deleted here.',
              `<button class="btn" data-action="set-sync-off">Turn off...</button>`)}`
          : `${row('Turn on sync', "Keeps Bearings the same on your phone and laptop. Changes are encrypted here before they go to your sync server, so it can't read them.",
              `<button class="btn primary" data-action="set-sync-on">Turn on sync</button>`)}
            ${['taken', 'other'].includes(problem) ? row('Take back the server', 'For when the Bearings using it can\'t be opened on any device any more. Needs your Cloudflare account.',
              '<button class="btn" data-action="set-sync-free">Take back...</button>') : ''}`}
      </ul>
      <p class="hint">Your sync server: ${esc(sync.serverName())}</p>
    </section>`;
}

function notifyBlock() {
  if (!sync.available()) return '';
  const n = notify.status();
  const kinds = notify.kindsOf(state.settings);
  let note;
  let control = '';
  if (!n.supported) note = n.needsHomeScreen
    ? 'On an iPhone, notifications work once Bearings is on your home screen: in Safari, tap Share, then Add to Home Screen, and open Bearings from there.'
    : "This browser can't show notifications from Bearings.";
  else if (n.needsHomeScreen) note = 'On an iPhone, notifications work once Bearings is on your home screen: in Safari, tap Share, then Add to Home Screen, and open Bearings from there.';
  else if (!n.syncOn) note = 'Off. Turn on sync first: reminders come from your sync server, so they arrive while Bearings is closed.';
  else if (n.on) {
    note = n.permission === 'granted'
      ? 'On for this device. Reminders arrive while the browser is running, even with Bearings closed.'
      : 'On, but this browser has stopped allowing notifications from Bearings. Allow them again in the browser\'s site settings.';
  } else if (n.permission === 'denied') note = 'Blocked in this browser. Allow notifications for Bearings in the browser\'s site settings, then turn them on here.';
  else note = n.anyOn ? 'Off on this device. They\'re on for another of your devices.' : 'Off.';
  let last = '';
  if (n.on) {
    notify.checkDelivery();
    const d = n.delivery;
    if (d && !d.on) last = '<p class="set-note is-warn">Your sync server doesn\'t have this device\'s notification address. Turn notifications off here, then on again.</p>';
    else if (d?.last) {
      const t = new Date(d.last.at);
      const when = `${fmtLong(toKey(t))} at ${t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
      last = d.last.result === 'ok'
        ? `<p class="hint" id="notify-last">Last one to this device: accepted by ${esc(d.last.host)}, ${esc(when)}.</p>`
        : `<p class="set-note is-warn" id="notify-last">Last one to this device didn't go through (${esc(when)}): ${esc(d.last.host)} answered ${esc(String(d.last.status))}${d.last.reason ? ` ${esc(d.last.reason)}` : ''}.</p>`;
    }
  }
  if (n.supported && !n.needsHomeScreen && n.syncOn) {
    control = n.on
      ? `${row('Send a test', 'Sends one notification to this device through your sync server, to check the whole path.',
          `<button class="btn" data-action="set-notify-test">Send a test</button>`)}
        ${row('Turn off on this device', 'This device stops getting notifications. Your other devices keep theirs.',
          `<button class="btn" data-action="set-notify-off">Turn off</button>`)}`
      : row('Turn on for this device', 'Your browser asks for your OK first.',
          `<button class="btn primary" data-action="set-notify-on">Turn on</button>`);
  }
  const choices = notify.KINDS.map((k) => `<label class="opt"><input type="checkbox" data-change="set-notify-kind" value="${k.key}" ${kinds[k.key] ? 'checked' : ''}>
      <span><b>${esc(k.label)}</b> ${esc(k.text)}</span></label>`).join('');
  return `<section class="block">
      <h2>Notifications</h2>
      <p class="set-note ${n.problem || (n.on && n.permission !== 'granted') ? 'is-warn' : ''}" id="notify-state">${esc(n.problem || note)}</p>
      ${last}
      ${control ? `<ul class="set-list">${control}</ul>` : ''}
      <fieldset class="notify-kinds"><legend>What sends a notification</legend>${choices}</fieldset>
      <p class="hint">Notifications are a short nudge with no details, such as "A bill is due tomorrow", since they show on a locked screen. Your sync server keeps only when each one is due; the words are sealed so it can't read them. Bearings works out the next 14 days of reminders whenever it's open.</p>
    </section>`;
}

function schoolBreaksLine() {
  const days = goodBreaks(state.settings.schoolDays);
  if (!days.length) return 'None yet. Breaks and days your school is closed can show on the calendar, like holidays do.';
  const end = days.reduce((m, d) => (d[1] > m ? d[1] : m), '');
  const n = days.length === 1 ? '1 break or closed day' : `${days.length} breaks and closed days`;
  return end < todayKey() ? `The last one ended ${fmtLong(end)}. Add the new year's when your school posts them.` : `${n}, through ${fmtLong(end)}.`;
}

function googleBlock() {
  const { on, connected, problem } = google.status();
  return `<section class="block">
      <h2>Google Calendar</h2>
      <p class="set-note ${problem || (on && !connected) ? 'is-warn' : ''}" id="google-state">${esc(google.describe())}</p>
      <ul class="set-list">
        ${on
          ? `${connected
              ? row('Sync now', 'Bearings syncs every minute while it\'s open. This checks right away.',
                `<button class="btn" data-action="set-google-sync">Sync now</button>`)
              : row('Sign in again', 'Google lets Bearings in for an hour at a time, and not after reloading. This opens a Google window; it closes by itself if you\'re still signed in.',
                `<button class="btn primary" data-action="set-google-sync">Sign in to Google</button>`)}
            ${row('Disconnect', 'Stops syncing. The Bearings calendar stays in Google, and everything stays here.',
              `<button class="btn" data-action="set-google-off">Disconnect...</button>`)}`
          : row('Connect Google Calendar', 'Makes a calendar called Bearings in your Google account and keeps it in step: events both ways, and your scheduled tasks shown there.',
              `<button class="btn primary" data-action="set-google-on">Connect</button>`)}
      </ul>
      <p class="hint">Bearings can only see and change the calendar it makes, not your others. Events go straight between this browser and Google; your sync server never sees them. Tasks changed in Google are put back: change them here.</p>
    </section>
    ${alertsBlock()}
    ${schoolBlock()}`;
}

const filterSteps = (known = google.banks()) => `<details class="filter-steps"><summary>Set up the Gmail filter first</summary>
  <ol class="steps">
    <li>In Gmail on a computer, click the search options button at the right end of the search box.</li>
    <li>In <b>From</b>, put ${known.length ? `<code>${esc(google.alertFilter())}</code>` : "the part after the @ in your bank's alert emails, like <code>mybank.com</code>. For two banks, put <b>OR</b> between them,"} and click <b>Create filter</b>.</li>
    <li>Tick <b>Apply the label</b>, choose <b>New label...</b>, name it <code>${esc(google.alertLabel)}</code>, then tick <b>Also apply filter to matching conversations</b> and click <b>Create filter</b>.</li>
  </ol>
  <p class="hint">Already made the filter? Add a new bank to its From box, with OR between them. The emails stay in your inbox as before; the label just marks them for Bearings.</p></details>`;

function alertsBlock() {
  const on = google.alertsOn();
  const a = google.alertSettings();
  const signedIn = google.alertsSignedIn();
  const accts = state.accounts.filter((x) => !x.deleted);
  const where = on
    ? google.banks().map((d) => `Alerts from ${esc(d)} go to ${esc(accts.find((x) => x.id === a.accounts[d])?.name || 'no account (skipped)')}`).join('. ')
    : '';
  return `<section class="block">
      <h2>Bank alerts</h2>
      <p class="set-note ${on && (!signedIn || google.status().alertProblem || google.alertCounts.unproven) ? 'is-warn' : ''}" id="alerts-state">${esc(google.describeAlerts())}</p>
      <ul class="set-list">
        ${on
          ? `${signedIn ? '' : row('Sign in again', 'Google lets Bearings in for an hour at a time, and not after reloading.',
              `<button class="btn primary" data-action="set-google-sync">Sign in to Google</button>`)}
            ${row('Where they go', `${where}.`, `<button class="btn" data-action="set-alerts-on">Change</button>`)}
            ${row('Turn off', 'Stops reading alerts. Purchases already added stay.', `<button class="btn" data-action="set-alerts-off">Turn off</button>`)}`
          : row('Read bank alerts from Gmail', 'Your bank emails you about each card purchase. While Bearings is open, it reads those emails and adds each purchase right away, so you only need to import a bank file now and then.',
              `<button class="btn primary" data-action="set-alerts-on" ${accts.length ? '' : 'disabled'}>Turn on</button>`)}
      </ul>
      ${filterSteps()}
      <p class="hint">Google's permission lets Bearings read Gmail; it's the only one that includes what an alert says. Bearings only opens mail with the ${esc(google.alertLabel)} label, and keeps only each purchase's date, amount and place, not card numbers. Your sync server never sees any of it. When you import a bank file, its copy of each purchase replaces the alert's.</p>
    </section>`;
}

const schoolSteps = (label) => `<details class="filter-steps"><summary>Set up forwarding and the Gmail filter first</summary>
  <ol class="steps">
    <li>Sign in to your school mail in a browser. In Outlook, open <b>Settings</b>, then <b>Mail</b>, then <b>Forwarding</b>.</li>
    <li>Turn on <b>Enable forwarding</b>, type your Gmail address, tick <b>Keep a copy of forwarded messages</b>, and click <b>Save</b>.</li>
    <li>In Gmail on a computer, click the search options button at the right end of the search box.</li>
    <li>In <b>Has the words</b>, put <code>to:you@school.edu OR from:school.edu</code>, with your own school address and the part after its @, and click <b>Create filter</b>.</li>
    <li>Tick <b>Apply the label</b>, choose <b>New label...</b>, name it <code>${esc(label)}</code>, then click <b>Create filter</b>.</li>
  </ol>
  <p class="hint">Your school mail stays in your school mailbox too. The label just marks it in Gmail.</p></details>`;

function schoolBlock() {
  const on = google.schoolOn();
  const signedIn = google.alertsSignedIn();
  return `<section class="block">
      <h2>School email</h2>
      <p class="set-note ${on && (!signedIn || google.status().schoolProblem) ? 'is-warn' : ''}" id="school-state">${esc(google.describeSchool())}</p>
      <ul class="set-list">
        ${on
          ? `${signedIn ? '' : row('Sign in again', 'Google lets Bearings in for an hour at a time, and not after reloading.',
              `<button class="btn primary" data-action="set-google-sync">Sign in to Google</button>`)}
            ${row('Label', `Bearings counts unread mail under ${esc(google.schoolLabel())} in Gmail.`, `<button class="btn" data-action="set-school-on">Change</button>`)}
            ${row('Turn off', 'Stops checking. Nothing in Gmail changes.', `<button class="btn" data-action="set-school-off">Turn off</button>`)}`
          : row('Show unread school email on Today', 'With your school mail forwarded to Gmail, Bearings shows how many school emails you haven\'t read, and who they\'re from.',
              `<button class="btn primary" data-action="set-school-on">Turn on</button>`)}
      </ul>
      ${schoolSteps(google.schoolLabel())}
      <p class="hint">Bearings only looks at unread mail under that label: who sent it and the subject. It doesn't open the emails or save any of it, and your sync server never sees it.</p>
    </section>`;
}

export function render() {
  const s = state.settings;
  const name = deviceName();
  const device = deviceUnlockOn();
  const syncOn = sync.status().on;
  const warnOn = s.overlapWarnings !== false;
  const options = LOCK_AFTER.map((m) => `<option value="${m}" ${Number(s.lockAfter) === m ? 'selected' : ''}>${minutesLabel(m)}</option>`).join('');

  return `<section class="page page-settings">
    <header class="page-head">
      <div><h1>Settings</h1><p class="lede">Calendar, locking, ${sync.available() ? 'sync, notifications, ' : ''}backups and privacy.</p></div>
      <div class="head-actions"><button class="btn" data-action="set-lock">${icon('lock')}Lock now</button></div>
    </header>

    <section class="block">
      <h2>Calendar</h2>
      <ul class="set-list">
        ${row('Overlap warnings', warnOn
          ? 'On. While you drag or resize something, its label says when it would share a time with something else.'
          : 'Off. Things can share a time without a warning.',
          `<button class="btn" data-action="set-overlap">${warnOn ? 'Turn off' : 'Turn on'}</button>`)}
        ${row('School breaks', schoolBreaksLine(), `<button class="btn" data-action="set-breaks">${goodBreaks(s.schoolDays).length ? 'Change' : 'Add'}</button>`)}
      </ul>
      <p class="hint">To skip warnings for just one event or task, open it and tick Skip overlap warnings.</p>
    </section>

    <section class="block">
      <h2>Unlocking</h2>
      ${keyNewsNote()}
      <ul class="set-list">
        ${row('Lock after', 'Bearings locks itself when it goes unused this long.',
          `<select id="set-lock-after" data-change="set-lock-after" aria-label="Lock after">${options}</select>`)}
        ${device || devicePossible
          ? row(esc(name), device ? `On. You can unlock with ${esc(name)} on this device.` : `Off. Turn it on to unlock with ${esc(name)} instead of typing.`,
            `<button class="btn" data-action="set-device">${device ? 'Turn off' : 'Turn on'}</button>`)
          : ''}
        ${row('Passphrase', !syncOn ? 'Change the passphrase you type to unlock this device.'
          : keyTimes().pass ? 'The same on every linked device. Change it here and it changes on all of them.'
            : 'Each linked device still has the one it was set up with. Open Bearings on all of them once, then change it here and they all use the new one.',
          `<button class="btn" data-action="set-pass">Change passphrase</button>`)}
        ${row('Recovery key', !syncOn ? 'Lost your recovery key? Make a new one.'
          : keyTimes().recovery ? 'The same on every linked device. Lost it? Make a new one, and the old one stops working on all of them.'
            : 'Open Bearings on all your linked devices once, then make a new one here. It works on every device, and any old ones stop working.',
          `<button class="btn" data-action="set-recovery">Make a new key</button>`)}
      </ul>
    </section>

    ${syncBlock()}

    ${notifyBlock()}

    ${googleBlock()}

    <section class="block">
      <h2>Backups</h2>
      ${damagedNote()}
      ${backupLine()}
      <ul class="set-list">
        ${row('Download a backup', 'An encrypted file with everything in Bearings. Keep it somewhere other than this device.',
          `<button class="btn primary" data-action="set-backup">Download backup</button>`)}
        ${row('Restore a backup', 'Replaces everything in Bearings on this device with a backup.',
          `<button class="btn" data-action="set-restore">Choose a file</button>`)}
      </ul>
      <input type="file" id="set-file" accept=".json,application/json" hidden data-change="set-restore-file">
    </section>

    <section class="block">
      <h2>Privacy</h2>
      <ul class="facts">
        <li>What you enter is encrypted on this device before it's saved, with AES-256. Only your passphrase${device ? `, your recovery key or ${esc(name)}` : ' or your recovery key'} can unlock it.</li>
        ${syncOn
          ? `<li>Sync sends encrypted copies of your records to your own sync server${sync.serverName().endsWith('workers.dev') ? ' on Cloudflare' : ''}. It can see how many records there are and when they change, but not what they say.</li>
        <li>A new device joins only with a one-time code from a linked device, plus your passphrase or recovery key.</li>`
          : sync.available()
            ? '<li>Bearings has no account. Your data stays on this device unless you turn on sync or download a backup.</li>'
            : '<li>Bearings has no account and no server of its own. Your data stays on this device unless you download a backup.</li>'}
        ${google.isOn()
          ? `<li>Google Calendar: the Bearings calendar in your Google account has your events and scheduled tasks, unencrypted, like any Google calendar. Google can read it. Bearings reaches only that calendar.</li>`
          : ''}
        <li>No ads, analytics or trackers. The page is set to refuse connections to sites other than ${google.isOn() ? 'your sync server and Google Calendar' : 'your sync server'}.</li>
        <li>GitHub Pages hosts the app's code, so GitHub can see when the page loads, like any website. It never sees what's inside Bearings.</li>
        <li>Backups stay encrypted. Each one opens with the passphrase or recovery key you had when you made it.</li>
        <li>There's no reset by email. If you forget your passphrase and lose your recovery key, nobody can get the data back.</li>
        <li>If this browser saved your passphrase, anyone using this device may be able to open Bearings.</li>
        <li>While it's unlocked, anyone using this device can see Bearings. It locks after ${minutesLabel(Number(s.lockAfter) || 15)} without use.</li>
      </ul>
    </section>

    <section class="block">
      <h2>This device</h2>
      ${updateLine() ? `<p class="set-note is-warn" id="update-state">${esc(updateLine())}</p>` : ''}
      <ul class="set-list">
        ${row('Erase Bearings', "Deletes everything Bearings saved on this device. Backups you downloaded aren't touched.",
          `<button class="btn danger" data-action="set-erase">Erase...</button>`)}
      </ul>
    </section>
  </section>`;
}

/* ---------- Unlocking ---------- */

onAction('set-lock', () => {
  closeDialog();
  lockEverywhere();
});

onAction('set-overlap', async () => {
  const on = state.settings.overlapWarnings === false;
  await saveSettings({ overlapWarnings: on });
  toast(on ? 'Overlap warnings are on' : 'Overlap warnings are off');
});

onAction('change:set-lock-after', async (el) => {
  await saveSettings({ lockAfter: Number(el.value) });
  toast(`Locks after ${minutesLabel(Number(el.value))} without use`);
});

// Turning it on asks for the passphrase, or a minute with Bearings open would be enough for someone
// who knows this device's PIN to give themselves a way in that lasts.
onAction('set-device', async (el) => {
  const name = deviceName();
  if (!deviceUnlockOn()) {
    openDialog(`<form class="editor" data-form="set-device" novalidate>
      ${dialogHead(`Turn on ${esc(name)}`)}
      <p class="hint">Anyone who can pass ${esc(name)} on this device, or knows its PIN or passcode, will be able to open Bearings here.</p>
      ${passInput('current', 'Passphrase', 'current-password', true)}
      ${dialogFoot('Continue')}
    </form>`);
    return;
  }
  el.disabled = true;
  try {
    await turnOffDeviceUnlock();
    toast(`${name} is off`);
  } catch (err) {
    toast(errorText(err));
    el.disabled = false;
  }
});

// A phone shows its Face ID prompt only right after a tap, so that comes as a step of its own.
onAction('form:set-device', async (form) => {
  if (!(await busy(form, 'Checking...', () => checkPassphrase(form.elements.current.value)))) return;
  const name = deviceName();
  openDialog(`<form class="editor" data-form="set-device-on" novalidate>
    ${dialogHead(`Turn on ${esc(name)}`)}
    <p class="confirm-text">Your passphrase is right. Now confirm with ${esc(name)}.</p>
    ${dialogFoot(`Use ${esc(name)}`)}
  </form>`).querySelector('[type="submit"]').focus();
});

onAction('form:set-device-on', async (form) => {
  if (!(await busy(form, 'Waiting...', turnOnDeviceUnlock))) return;
  closeDialog();
  toast(`${deviceName()} is on`);
});

onAction('dlg-close', (el) => closeFor(el)());

const passInput = (name, label, auto, focus = false) => `<label class="field"><span class="label">${label}</span>
  <input type="password" name="${name}" autocomplete="${auto}" autocapitalize="off" spellcheck="false" ${focus ? 'autofocus' : ''}></label>`;

const dialogHead = (title) => `<header class="editor-head">
    <h2 id="dlg-title">${title}</h2>
    <button type="button" class="btn icon ghost" data-action="dlg-close" aria-label="Close">${icon('x')}</button>
  </header>`;

const dialogFoot = (submit, cls = 'primary') => `<p class="form-error" role="alert"></p>
  <footer class="editor-actions">
    <span class="spacer"></span>
    <button type="button" class="btn cancel" data-action="dlg-close">Cancel</button>
    <button type="submit" class="btn ${cls}">${submit}</button>
  </footer>`;

// What a change here does to the other devices. ever: whether it was changed since devices share it.
const sharedHint = (ever) => (!sync.status().on
  ? 'Sync is off, so only this device changes for now. If you turn sync on later, your other devices switch to it then.'
  : `Your other linked devices switch to it the next time they're online, and the old one stops working.${ever ? '' : " A device that hasn't been opened since Bearings learned to do this needs its old one once more first."}`);

onAction('set-pass', () => {
  openDialog(`<form class="editor" data-form="set-pass" novalidate>
    ${dialogHead('Change passphrase')}
    ${passInput('current', 'Current passphrase', 'current-password', true)}
    ${passInput('next', 'New passphrase', 'new-password')}
    ${passInput('next2', 'Type the new one again', 'new-password')}
    <p class="hint">At least ${MIN_PASSPHRASE} characters. ${sharedHint(keyTimes().pass)} Your recovery key stays the same. Backups you already made still open with the old passphrase.</p>
    <p class="hint">This doesn't cut off a lost or stolen device: it may still open with the old passphrase, Face ID or Windows Hello. Erase it remotely first (Find My, on an iPhone).</p>
    ${dialogFoot('Change passphrase')}
  </form>`);
});

onAction('form:set-pass', async (form) => {
  const problem = newPassphraseError(form, 'next', 'next2');
  if (problem) return setError(form, problem);
  const ok = await busy(form, 'Saving...', () => changePassphrase(form.elements.current.value, form.elements.next.value));
  if (ok) {
    closeDialog();
    rerender();
    toast(await sentWords('Passphrase changed'));
  }
});

// Sends the change right away, and says how far it got.
async function sentWords(done) {
  if (!sync.status().on) return done;
  await Promise.race([sync.syncNow(), new Promise((r) => { setTimeout(r, 5000); })]);
  return sync.status().keysWaiting
    ? `${done} here. Your other devices get it once this one reaches the sync server.`
    : `${done}. Your other devices switch to it when they're next online.`;
}

let useNewKey = null; // puts the new recovery key that's being shown in place of the old one

onAction('set-recovery', () => {
  openDialog(`<form class="editor" data-form="set-recovery" novalidate>
    ${dialogHead('Make a new recovery key')}
    <p class="hint">Your old key keeps working until you've saved the new one. ${sharedHint(keyTimes().recovery)} Backups you already made still open with the old key, so keep it as long as you keep those.</p>
    ${passInput('current', 'Passphrase', 'current-password', true)}
    ${dialogFoot('Make a new key')}
  </form>`);
});

onAction('form:set-recovery', async (form) => {
  let made = null;
  const ok = await busy(form, 'Making a key...', async () => {
    made = await newRecoveryKey(form.elements.current.value);
    useNewKey = made.use;
  });
  if (!ok) return;
  openDialog(`<form class="editor" data-form="set-recovery-use" novalidate>
    ${dialogHead('Save your new recovery key')}
    ${recoveryKeyBlock(made.code)}
    <label class="opt"><input type="checkbox" name="saved"><span>I saved my new recovery key</span></label>
    <p class="hint">Until you choose Use this key, the old one stays.</p>
    ${dialogFoot('Use this key')}
  </form>`);
});

onAction('form:set-recovery-use', async (form) => {
  if (!form.elements.saved.checked) return setError(form, 'Save the key first, then tick the box.');
  if (!(await busy(form, 'Saving...', () => useNewKey()))) return;
  useNewKey = null;
  closeDialog();
  rerender();
  toast(await sentWords('Recovery key changed'));
});

/* ---------- Backups ---------- */

onAction('set-backup', async (el) => {
  el.disabled = true;
  try {
    const backup = await makeBackup();
    const saved = await saveFile(`bearings-backup-${todayKey()}.json`, JSON.stringify(backup));
    if (saved) {
      if (!behind()) await saveSettings({ lastBackupAt: Date.now() });
      toast('Backup downloaded');
    }
  } catch (err) {
    toast(errorText(err));
  } finally {
    el.disabled = false;
  }
});

onAction('set-restore', () => document.getElementById('set-file')?.click());

let picked = null;
let useRecovery = false;

function restoreDialog() {
  const when = new Date(picked.exportedAt);
  const made = Number.isNaN(when.getTime()) ? 'an earlier date' : fmtLong(toKey(when));
  openDialog(`<form class="editor" data-form="set-restore" novalidate>
    ${dialogHead('Restore this backup?')}
    <p class="confirm-text">This backup is from ${esc(made)}. Restoring it replaces everything in Bearings on this device. Afterward, Bearings unlocks with the passphrase and recovery key that go with the backup.${sync.status().on ? ' Sync turns off on this device. Turning it back on mixes the backup with what your other devices have, keeping the latest version of each item. The passphrase and recovery key changed last, here or there, are then used everywhere.' : ''}</p>
    ${useRecovery
      ? `<label class="field"><span class="label">The backup's recovery key</span><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" autofocus></label>`
      : passInput('pass', "The backup's passphrase", 'current-password', true)}
    <p><button type="button" class="link" data-action="set-restore-mode">${useRecovery ? 'Use the passphrase instead' : 'Use the recovery key instead'}</button></p>
    ${dialogFoot('Replace with backup', 'danger-solid')}
  </form>`);
}

onAction('change:set-restore-file', async (el) => {
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  try {
    picked = readBackup(await readFile(file));
    useRecovery = false;
    restoreDialog();
  } catch (err) {
    toast(errorText(err));
  }
});

onAction('set-restore-mode', () => {
  useRecovery = !useRecovery;
  restoreDialog();
});

onAction('form:set-restore', async (form) => {
  const secret = useRecovery ? { recovery: form.elements.code.value } : { passphrase: form.elements.pass.value };
  if (!(secret.recovery || secret.passphrase || '').trim()) return setError(form, 'Fill this in to open the backup.');
  const hadDevice = deviceUnlockOn();
  const hadSync = sync.status().on;
  const ok = await busy(form, 'Restoring...', () => restoreBackup(picked, secret));
  if (!ok) return;
  picked = null;
  closeDialog();
  const again = [hadDevice && deviceName(), hadSync && 'sync'].filter(Boolean).join(' and ');
  toast(again ? `Backup restored. Turn ${again} back on here if you want ${hadDevice && hadSync ? 'them' : 'it'}.` : 'Backup restored');
});

/* ---------- Erasing ---------- */

onAction('set-erase', () => {
  openDialog(`<form class="editor" data-form="set-erase" novalidate>
    ${dialogHead('Erase Bearings on this device?')}
    <p class="confirm-text">Everything Bearings saved here is deleted and can't be brought back, except from a backup you downloaded. ${state.settings.lastBackupAt ? '' : "You haven't made a backup yet."}</p>
    <label class="opt"><input type="checkbox" name="sure"><span>I understand this can't be undone</span></label>
    ${dialogFoot('Erase everything', 'danger-solid')}
  </form>`);
});

onAction('form:set-erase', async (form) => {
  if (!form.elements.sure.checked) return setError(form, 'Tick the box to confirm.');
  await eraseHere(form);
});

/* ---------- Sync ---------- */

onAction('set-sync-on', () => {
  openDialog(`<form class="editor" data-form="set-sync-on" novalidate>
    ${dialogHead('Turn on sync?')}
    <p class="confirm-text">Bearings will send encrypted copies of everything here to your sync server, ${esc(sync.serverName())}, and keep them up to date. The server can't read them: they're locked with the same key as this device's copy.</p>
    <p class="hint">Linked devices share one passphrase and one recovery key: the ones changed last. If this server already has your other devices on it, know theirs before you turn this on.</p>
    <p class="hint">To add a device, link it from here with a one-time code.</p>
    ${dialogFoot('Turn on sync')}
  </form>`);
});

onAction('form:set-sync-on', async (form) => {
  const ok = await busy(form, 'Turning on...', () => sync.turnOn());
  rerender(); // when the server is taken, Settings behind this now shows how to take it back
  if (ok) {
    closeDialog();
    toast('Sync is on');
    notify.refresh();
  }
});

// Made once, so closing this to look at Cloudflare doesn't change it.
let resetCode = '';

onAction('set-sync-free', () => {
  resetCode ||= newResetCode();
  openDialog(`<form class="editor" data-form="set-sync-free" novalidate>
    ${dialogHead('Take back your sync server?')}
    <p class="confirm-text">Only do this if the Bearings using the server can't be opened on any device. It erases the server's copy and starts it over with what's on this device. A device that still used it stops syncing, but keeps what it has.</p>
    <ol class="steps">
      <li>Sign in at <b>dash.cloudflare.com</b>. Open <b>Workers &amp; Pages</b>, then <b>${esc(sync.serverName().split('.')[0])}</b>, then <b>Settings</b>.</li>
      <li>Next to <b>Variables and Secrets</b>, choose <b>Add</b>. Set the type to <b>Secret</b> and the name to <code>RESET_CODE</code>, and paste the code below as its value.</li>
      <li>Choose <b>Deploy</b>, then come back here and finish.</li>
    </ol>
    <label class="field"><span class="label">Code (already added one there? Put that here instead)</span>
      <input name="code" value="${esc(resetCode)}" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
    <p><button type="button" class="btn" data-action="set-free-copy">Copy the code</button></p>
    ${dialogFoot('Erase it and start over', 'danger-solid')}
  </form>`);
});

onAction('set-free-copy', async (el) => {
  try {
    await navigator.clipboard.writeText(el.closest('form').elements.code.value.trim());
    toast('Code copied');
  } catch {
    toast('Copying was blocked. Select the code and copy it instead.');
  }
});

onAction('form:set-sync-free', async (form) => {
  const code = form.elements.code.value.trim();
  if (!code) return setError(form, 'Put in the code you added in Cloudflare.');
  const ok = await busy(form, 'Starting over...', () => sync.takeBack(code));
  if (!ok) return;
  resetCode = '';
  closeDialog();
  rerender();
  toast('The server is yours again and sync is on. You can delete RESET_CODE in Cloudflare.');
  notify.refresh();
});

/* ---------- Notifications ---------- */

onAction('set-notify-on', async (el) => {
  const asking = notify.turnOnHere(); // asks for permission now, while it's still the click
  el.disabled = true;
  try {
    await asking;
    toast('Notifications are on for this device');
  } catch (err) {
    toast(errorText(err));
  } finally {
    el.disabled = false;
    rerender();
  }
});

onAction('set-notify-off', async (el) => {
  el.disabled = true;
  try {
    await notify.turnOffHere();
    toast('Notifications are off on this device');
  } catch (err) {
    toast(errorText(err));
  } finally {
    el.disabled = false;
    rerender();
  }
});

onAction('set-notify-test', async (el) => {
  el.disabled = true;
  try {
    await notify.sendTest();
    toast('Sent. It should show in a few seconds; Settings then says how it went.');
  } catch (err) {
    toast(errorText(err));
  } finally {
    el.disabled = false;
  }
});

onAction('change:set-notify-kind', async (el) => {
  try {
    await notify.setKinds({ [el.value]: el.checked });
  } catch (err) {
    toast(errorText(err));
  }
});

onAction('set-sync-now', async (el) => {
  el.disabled = true;
  await sync.syncNow();
  el.disabled = false;
  toast(sync.status().problem ? sync.describe() : 'Synced');
});

onAction('set-sync-link', async (el) => {
  el.disabled = true;
  let code = '';
  try {
    code = await sync.makeLinkCode();
  } catch (err) {
    toast(errorText(err));
    return;
  } finally {
    el.disabled = false;
  }
  openDialog(`<div class="editor">
    ${dialogHead('Link a device')}
    <p class="confirm-text">On the other device, open Bearings and choose <b>Link this device</b>. Type this code, then the passphrase you use here.</p>
    <p class="recovery-key link-code"><span>${esc(code.slice(0, 10))}</span><wbr><span>${esc(code.slice(10))}</span></p>
    <p class="hint">The code works once, for the next 10 minutes. If Bearings is already set up on the other device, erase it there first in Settings, after backing up anything you want to keep.</p>
    <footer class="editor-actions">
      <span class="spacer"></span>
      <button type="button" class="btn primary" data-action="dlg-close">Done</button>
    </footer>
  </div>`);
});

onAction('set-sync-off', () => {
  openDialog(`<form class="editor" data-form="set-sync-off" novalidate>
    ${dialogHead('Turn off sync?')}
    <p class="confirm-text">This device stops sending and getting changes. Everything here stays. Your other devices keep syncing with each other.</p>
    <label class="opt"><input type="checkbox" name="erase"><span>Also erase the copy on the sync server. Every device stops syncing, and the server is ready to start over.</span></label>
    ${dialogFoot('Turn off sync')}
  </form>`);
});

onAction('form:set-sync-off', async (form) => {
  const erase = form.elements.erase.checked;
  const ok = await busy(form, erase ? 'Erasing...' : 'Turning off...', async () => {
    // The server forgets this device's notifications first, while it still can.
    if (notify.status().on) await notify.turnOffHere().catch(() => {});
    await sync.turnOff({ erase });
  });
  if (ok) {
    closeDialog();
    rerender();
    toast(erase ? "Sync is off and the server's copy is erased" : 'Sync is off on this device');
  }
});

/* ---------- Google Calendar ---------- */

const googleConnect = async (el, first) => {
  const signing = first ? google.connect() : google.reconnect(); // opens Google's window now, while it's still the click
  el.disabled = true;
  try {
    await signing;
    toast(google.status().problem ? google.describe() : first ? 'Google Calendar connected' : 'Synced with Google Calendar');
  } catch (err) {
    toast(google.problemText(err));
  } finally {
    el.disabled = false;
    rerender();
  }
};

onAction('set-google-on', (el) => googleConnect(el, true));

onAction('set-google-sync', async (el) => {
  if (!google.ready()) return googleConnect(el, false); // signed out, or missing a permission now needed
  el.disabled = true;
  await google.syncNow();
  el.disabled = false;
  toast(google.status().problem ? google.describe() : 'Synced with Google');
});

// One bank in the alerts dialog: where its emails come from, and the account they go to.
let bankRows = 0;
function bankRow(domain, chosen) {
  const n = bankRows++;
  const accts = state.accounts.filter((x) => !x.deleted && x.kind !== 'cash');
  return `<fieldset class="bank-row">
      <legend class="sr-only">Bank ${n + 1}</legend>
      <label class="field"><span class="label">Alerts come from<span class="sr-only">, bank ${n + 1}</span></span>
        <input name="bank-${n}" data-role="bank" value="${esc(domain)}" placeholder="alerts@mybank.com" maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="email"></label>
      <label class="field"><span class="label">Its alerts go to<span class="sr-only">, bank ${n + 1}</span></span>
        <select name="acct-${n}" data-role="acct"><option value="">No account (skip them)</option>${accts.map((x) => `<option value="${esc(x.id)}" ${x.id === chosen ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    </fieldset>`;
}

let banksWere = {}; // what the form opened with

onAction('set-alerts-on', () => {
  const known = google.banks();
  const accounts = google.alertSettings()?.accounts || {};
  banksWere = accounts;
  bankRows = 0;
  openDialog(`<form class="editor" data-form="set-alerts-on" novalidate>
    ${dialogHead(google.alertsOn() ? 'Where bank alerts go' : 'Read bank alerts from Gmail?')}
    <div class="bank-rows">${known.length ? known.map((d) => bankRow(d, accounts[d])).join('') : bankRow('', '')}</div>
    <button class="btn" type="button" data-action="alerts-more">${icon('plus')}Add another bank</button>
    <p class="hint">Use the address your bank's alert emails come from. Bearings keeps the part after the @, encrypted with everything else. To take a bank out, clear its address.</p>
    <p class="hint">It reads alerts worded like "Posted charge for $50.00 on 12/08 at...". Emails worded another way are skipped.</p>
    ${google.alertsOn() ? '' : `<p class="confirm-text">A Google window opens. Google will ask to let Bearings read your Gmail: it's the only permission that includes what an alert says. Bearings only opens mail with the ${esc(google.alertLabel)} label, from a week ago on.</p>${filterSteps([])}`}
    ${dialogFoot(google.alertsOn() ? 'Save' : 'Turn on')}
  </form>`);
});

onAction('alerts-more', (el) => {
  const rows = el.closest('form').querySelector('.bank-rows');
  rows.insertAdjacentHTML('beforeend', bankRow('', ''));
  rows.lastElementChild.querySelector('input').focus();
});

onAction('form:set-alerts-on', async (form) => {
  let accounts = {};
  for (const r of form.querySelectorAll('.bank-row')) {
    const input = r.querySelector('[data-role="bank"]');
    const typed = input.value.trim();
    const account = r.querySelector('[data-role="acct"]').value || null;
    const stop = (text) => { setError(form, text); input.focus(); };
    if (!typed) {
      if (account && !input.defaultValue) return stop("Type the address that bank's alerts come from.");
      continue;
    }
    const domain = cleanDomain(typed);
    if (!domain) return stop(`"${typed.slice(0, 60)}" isn't a bank's email address. It looks like alerts@mybank.com.`);
    if (domain in accounts) return stop(`${domain} is there twice.`);
    if (account && !state.accounts.some((x) => x.id === account && !x.deleted)) {
      setError(form, 'That account was deleted. Pick another.');
      return r.querySelector('[data-role="acct"]').focus();
    }
    accounts[domain] = account;
  }
  // A bank added on another device while this was open stays.
  accounts = changedHere({ banks: banksWere }, { banks: accounts }, { banks: google.alertSettings()?.accounts }, ['banks']).banks || {};
  const was = google.alertsOn();
  const known = google.banks();
  if (!Object.keys(accounts).length) {
    if (!known.length) {
      setError(form, "Type the address your bank's alerts come from.");
      return form.querySelector('[data-role="bank"]').focus();
    }
    if (await busy(form, 'Saving...', async () => { await google.saveAlertAccounts({}); if (was) await google.alertsOff(); })) {
      closeDialog();
      toast(was ? 'Bank taken out, and bank alerts turned off' : 'Bank taken out');
      rerender();
    }
    return;
  }
  if (!Object.values(accounts).some(Boolean)) {
    setError(form, 'Pick an account for at least one bank.');
    return form.querySelector('[data-role="acct"]').focus();
  }
  const added = Object.keys(accounts).filter((d) => !known.includes(d));
  const working = was ? null : google.alertsConnect(accounts); // opens Google's window while it's still the click
  const plainly = (err) => { throw Object.assign(new Error(google.problemText(err)), { plain: true }); };
  const ok = await busy(form, was ? 'Saving...' : 'Connecting...', () => (working ? working.catch(plainly) : google.saveAlertAccounts(accounts)));
  if (ok) {
    closeDialog();
    toast(!was ? 'Bank alerts turned on' : added.length ? `Saved. Add ${added.join(' and ')} to your Gmail filter too.` : 'Saved');
    rerender();
  }
});

onAction('set-alerts-off', async () => {
  await google.alertsOff();
  toast('Bank alerts turned off');
  rerender();
});

let breaksWere = []; // what the form opened with

onAction('set-breaks', () => {
  breaksWere = state.settings.schoolDays;
  openDialog(`<form class="editor" data-form="set-breaks" novalidate>
    ${dialogHead('School breaks')}
    <label class="field"><span class="label">One a line: the dates, then a name</span>
      <textarea name="days" rows="9" autocomplete="off" placeholder="2026-12-19 to 2027-01-03 Winter break&#10;2027-04-05 School closed" autofocus>${esc(schoolDaysText(state.settings.schoolDays))}</textarea></label>
    <p class="hint">Dates can be like 2026-12-24 or 12/24/2026. They're encrypted with everything else, and show on every device you've linked.</p>
    ${dialogFoot('Save')}
  </form>`);
});

onAction('form:set-breaks', async (form) => {
  const { days, error } = parseSchoolDays(form.elements.days.value);
  if (error) {
    setError(form, error);
    return form.elements.days.focus();
  }
  const now = breaksOnTop(breaksWere, days, state.settings.schoolDays);
  if (await busy(form, 'Saving...', () => saveSettings({ schoolDays: now }))) {
    closeDialog();
    toast(now.length ? 'School breaks saved' : 'School breaks cleared');
  }
});

onAction('set-school-on', () => {
  const on = google.schoolOn();
  openDialog(`<form class="editor" data-form="set-school-on" novalidate>
    ${dialogHead(on ? 'School email label' : 'Show unread school email?')}
    <label class="field"><span class="label">Gmail label</span>
      <input name="label" value="${esc(google.schoolLabel())}" maxlength="80" autocomplete="off"></label>
    ${on ? '' : `<p class="confirm-text">If this device isn't signed in to Gmail yet, a Google window opens. Bearings only looks at unread mail under this label.</p>${schoolSteps(google.schoolLabel())}`}
    ${dialogFoot(on ? 'Save' : 'Turn on')}
  </form>`);
});

onAction('form:set-school-on', async (form) => {
  const label = cleanLabel(form.elements.label.value);
  if (!label) return setError(form, 'Type the Gmail label your school mail gets.');
  const was = google.schoolOn();
  const working = google.schoolConnect(label); // opens Google's window while it's still the click, when needed
  const plainly = (err) => { throw Object.assign(new Error(google.problemText(err)), { plain: true }); };
  const ok = await busy(form, was ? 'Saving...' : 'Connecting...', () => working.catch(plainly));
  if (ok) {
    closeDialog();
    toast(was ? 'Saved' : 'School email turned on');
    rerender();
  }
});

onAction('set-school-off', async () => {
  await google.schoolOff();
  toast('School email turned off');
  rerender();
});

onAction('set-google-off', () => {
  openDialog(`<form class="editor" data-form="set-google-off" novalidate>
    ${dialogHead('Disconnect Google Calendar?')}
    <p class="confirm-text">Bearings stops syncing with Google, on every device you've linked. The Bearings calendar stays in your Google account with what's in it now; delete it in Google Calendar if you don't want it. Nothing here changes.</p>
    ${dialogFoot('Disconnect')}
  </form>`);
});

onAction('form:set-google-off', async (form) => {
  const ok = await busy(form, 'Disconnecting...', () => google.disconnect());
  if (ok) {
    closeDialog();
    toast('Google Calendar disconnected');
  }
});
