# Bearings

A personal tool for getting your bearings each day: what's happening now, what's next,
and what still needs a time.

Bearings runs entirely in the browser. Tasks, events and money are stored on the device you
use it on; this site only serves the app. Sync, when it's turned on, keeps an encrypted copy on
your own sync server (`server/`) so your phone and laptop stay the same.

Run it locally with `python tools/serve.py 5173`, then open http://localhost:5173.
That server also stands in for the sync server, so http://localhost:5173 and
http://127.0.0.1:5173 can be linked like two devices. The checks are at `tests.html`;
`tests.html?server` also checks the stand-in (restart serve.py first; it ends erased).
Adding `?live` to a local address uses the real sync server instead of the stand-in.

## Suggested times and moving tasks

A missed task on Today gets buttons that find it a free time (`js/plan.js`). "Later today" is the
first free time between now and midnight. The next day button keeps the task's start time when that's
free. If not, it takes the next free time later that day, or the last one before it when nothing later is
free. Then it tries the days after, up to two weeks. Any hour can be offered. A task's own time
limits still win, and one task can't run past midnight.

Dragging, resizing or moving a repeating task with a button changes only that one: the next one
goes back to its usual day, time and length. The task keeps what's usual beside it (`once`, in
`js/repeat.js`). A new time or length in the full form changes the later ones too, unless "Only this
one" is ticked. The form opens with it ticked from "Pick a time" on a missed task, and when the task's
time or length is already only this one's. After that only you change it, and the form says what the
next one will do either way. If the task's own limits are changed so its usual time no longer fits, the
next one waits in To be scheduled. Version 38 and older don't know `once`:
checking off a moved task there puts the next one at the moved time, and the one after goes back
once it's checked off on a newer version.

## Money

Money reads the files banks let you download: CSV, and Quicken or OFX (`.qfx`, `.ofx`,
`.qbo`). There's no bank connection, so it costs nothing and no one else holds a login.
The file is read on the device and only each transaction's date, amount and description
are kept; account numbers aren't stored. A number of 6 or more digits inside a description
(banks sometimes include one) keeps only its last 4. For a CSV you match its columns once, and Bearings
remembers them for that bank's files. Transactions can also be added by hand.

Downloads that overlap don't make duplicates. Each transaction gets an id made from what it
is (the bank's own id in Quicken and OFX files, or the date, amount, description and its
place among identical ones in a CSV), keyed with HMAC-SHA-256 so the id is the same on every
device but the sync server can't work back from it. Something deleted stays deleted when
the same file comes in again.

The budget gives each spending category a monthly amount (a change applies from that month
on) and shows what's left. Transactions are sorted into categories by learning: sort one, and
later ones whose description starts the same way are sorted like it. Transfers between your
own accounts count as neither income nor spending. Bearings pairs the two sides when the
amounts match within four days and one reads like a transfer, and for an account kept by
hand (no bank file) it adds that account's side itself. The suggested categories aren't
saved until you change one, so two devices never make two copies.

Bills repeat on a schedule. Bearings spots charges from the same place about a month apart
at about the same amount and suggests them; you add or dismiss each. Three days before a bill
is due, a "Pay ..." task comes up on Today. A payment whose description starts with the
bill's words, near its due date and close to its amount (any amount for a bill that varies),
marks it paid and checks the task off. Checking the task off by hand counts too. Planned
expenses are one-time costs with a date; Bearings spreads each over the months until then
and gets a reminder task the same way. Savings goals are tracked by an account's balance,
split between goals that share an account. The month's setting aside shows beside the budget.
Reminder tasks get ids made from the bill and due date, so two devices never add the same one twice.

A Loan account (from an OFX credit line, or picked by hand) shows what's owed on it. It isn't counted
as money to spend, payments into it pair as transfers, and charges inside it (its interest or
insurance) aren't offered as bills.

Cash is an account you keep by hand. Count it now and then: less than Bearings expected goes to
Cash spending, more waits for you to sort. You can also write down a cash purchase in any
category. ATM withdrawals and cash deposits in your bank files move money into and out of it.
If you earn tips: after a shift in your calendar's Work category ends, Today asks for that
shift's tips (or "No tips"), with a box for cash and one for each account kept by hand (no bank
files, like a payment app), so tips can go to either or both; the cash section shows tips this
week, this month and per shift. Cash shows on its own in the money line and in "Can I afford
it?", where it's offered as a way to pay when the bank side is short, rather than being added
to what's to spare.

"Can I afford it?" (on Today and in the budget) says a purchase fits when its category has that
much left this month, if it has a budget, and the everyday accounts (checking, cards, other)
have that much to spare: their balances less the bills still due this month, what should be
set aside for planned expenses by now, and this month's share toward goals. Pay not yet in
isn't counted. When it doesn't fit, it shows how far short it is and ways to make it fit: wait
until the date it would (when the category's budget starts over, or after the paydays Bearings
recognizes from regular deposits), set aside an amount each week (saved as a planned expense),
move budget from another category for this month only, or take from what's set aside for a
planned expense (made up over its remaining months). Nothing changes until you pick one.

## Holidays

The calendar labels holidays on their day: US federal holidays (and the weekday they're observed on when they fall on a weekend), common observances like Mother's Day and the daylight saving changes, Christian holidays (worked out from Easter), and your school's breaks. The holidays are worked out on your device in `js/holidays.js`, so nothing is fetched. A holiday is a label, not an event, so it never blocks scheduling.

School breaks follow no rule, so you type or paste them in Settings > Calendar, one a line (`2026-12-19 to 2027-01-03 Winter break`). They're kept in the encrypted settings and sync to your other devices.

## Google Calendar

Settings can connect a calendar called "Bearings" that Bearings makes in your Google account.
Events go both ways (adding, moving, renaming and deleting, repeats and changed days included);
scheduled tasks are shown there, and put back if they're changed in Google. All-day events and
repeats Bearings can't do are left out. It syncs about once a minute while Bearings is open.

The browser talks to the Calendar API itself (OAuth 2.0 for browser apps: no client secret, no
outside script, no sync server). The sign-in key is the "Bearings web" client in the Bearings
Google Cloud project, in `js/config.js`; it asks only for `calendar.app.created`, which reaches
calendars Bearings made and no others. Google's key lasts an hour and is kept only in memory,
so after that or a reload Settings asks to sign in again. `oauth.html` is the page Google
returns to; it hands the key to Bearings and closes. `js/gcal.js` turns events into Google's
form and back and decides what changes where (the later change wins); `js/google.js` signs in
and syncs. While the Google project is in Testing, only its test users can connect.

## Bank alerts

Settings can also read the emails a bank sends for each card purchase (it reads
this wording: "Posted charge for $50.00 on 12/08 12:00 UTC at Venmo, ... for your
Debit card ending in ..."). A Gmail filter puts a label called "Bearings" on the banks' mail;
while Bearings is open, about once a minute, each new alert with that label becomes a
transaction in the account chosen for that bank, and is sorted like any other. Which
banks, and which account each goes to, is set in Settings and kept encrypted; the code names none. Denied charges
and other mail are skipped; only the date, amount and place are kept, never card digits. When a
bank file is imported later, its copy of each purchase (same account and amount, dated from a
day before to four days after) replaces the alert's copy and keeps its category.

It asks Google for `gmail.readonly`: the narrower `gmail.metadata` leaves out both the preview
line and the body, where an alert's amount is (tried first). Bearings limits itself
instead: it lists only mail with the Bearings label and reads each alert's body (or preview line)
for the purchase. `js/alerts.js` reads alerts and matches them to file transactions;
`js/google.js` fetches them. The ids of emails already read, and a keyed hash of each
bank's domain (never the domain itself), are kept on the device, outside the encrypted records.

## School email

If a school blocks outside apps from reading its mail but lets students forward it, that mail
is forwarded to Gmail, where a filter (`to:you@school.edu OR from:school.edu`) puts a label on
it, "School" unless changed in Settings. While Bearings is open, with the same Gmail permission
as bank alerts, it asks Gmail how many emails under that label are unread and, for the newest
three, who sent them and the subject. Today shows that, with a link to the label in Gmail.
Nothing from school mail is saved: it's held in memory while Bearings is open. `js/school.js`
has the label and wording; `js/google.js` asks Gmail.

## Magnetism

The Magnetism tab holds who you are now and what you believe. **About me** has four short write-ups
(where I am now, strengths, struggles, what matters most right now), each showing when it was last
updated. **Pieces** are your beliefs in layers (root, theology, center, principles), each resting on
the one above, with the isms and perspectives behind them, open questions, and what you've taken out
and why. Practices are pieces too, but they're listed with your plans, and so are the weekly question
and what's drifting (see Tasks & Planning). Changing a belief says how many plans are built on it to
check, with a button that goes to them. It's all kept in the `life` store, encrypted and synced like
everything else; `js/life.js` has the layers and checks, `js/magnetism.js` the weekly question and
drift, `js/views/life.js` the screen.

## Tasks & Planning

One item in the menu with a switch at the top: **Tasks** (`#tasks`) is the list, **Plans** (`#plans`)
your plans and practices.

**What needs you**, on Plans, folds away what's waiting: this week's question, plans whose time is over
(mark done, carry on or drop), plans built on something you changed, practices and beliefs that are
drifting, plans that haven't moved in a month (unless their own time is more than a year away), and
beliefs marked as conflicting. It also mentions
plans not built on a belief yet and beliefs no plan uses. Tasks says the same in a line that leads
there, only when something is waiting. `js/needs.js` works it out from what's already saved, and
`js/views/planning.js` draws it.

**Where things come from.** A task, a plan and a practice each show the beliefs behind them, and a
task the plan it serves. Pressing one goes to it, marks it for a moment, and shows a Back link. That
link, and the browser's own Back, return to the same place with the same form open and anything
typed in it kept. Only Back opens it by itself. Reached another way, opening the same thing brings what
was typed back and says so (`js/aside.js`). If it was saved since, only what you typed is put on top of
it, and a line names anything changed in both places. A task's form that stays open while another device
saves the task does the same when you press Save, Mark done or Skip this one. The way back is held in
memory only (`js/jump.js`): the browser's history, which isn't encrypted, gets a random number and none
of your words.

The line on Plans draws your life in time order: what's
behind you, Now, what's ahead, then Someday. It's drawn from the plans themselves, so there's no
second copy. Years with nothing in them take no room and are said in words. A stop names a few
things and counts the rest; press its time to see all of it below the line, or press a name to
change it. Earlier, Now and Later move along the line, Find goes to one thing, and Read as text
writes all of it out.

**Plans** are for a month, a year, a later year or Someday. Each one says what done looks like, which
bigger plan it serves and which beliefs and practices it's built from, and links the tasks and money
goals that carry it out, with how they're going (a repeating task counts how many times it
was done this month, and stays linked as it repeats).

Where a plan stands is worked out from what's linked to it and its time, and always said in words:
**moving** (something linked was done, or money went in, in the last 30 days), **behind** (its time is
over, something linked is past its date, a routine is mostly missed, or savings are under an even
pace), **not started**, or **not known**. With nothing linked it says so and doesn't guess.

**From your past** adds what happened before Bearings: a name and a year, with a month, a day, an end
or a note if you like, or that it's still going. **Something changed** is for what happened to you: it goes through your plans,
to keep, move or end each, saved together with one Undo. Marks and changes are kept in the `life`
store beside the plans (`kind` is `mark` or `change`). A plan also keeps the time it was first made
for (`firstTime`, plans made from now on) and each move since (`moves`), with whether it ran late, you
chose it, or a change caused it. Marking a plan done once its time is over asks when you finished it, so
it's filed under the right month or year (`closedOn`), and the plan's form can change that later. `js/tree.js` works out the stops, the standings and the text;
`js/views/tree.js` is the screen, `planedit.js` and `pastedit.js` beside it the forms.

## Records

The Records tab keeps personal information ready for forms: personal details, contact, IDs
and documents, address history, education, work history, family and references, health and
vehicles. Every value has a Copy button (dates copy as 01/02/1990), and ID, VIN and policy
numbers stay hidden until you tap Show. Address, school and work histories show how far back
they go and any months not covered, since background forms ask for a full history. Records
live in the `life` store as `kind: 'record'`, encrypted and synced like the rest;
`js/records.js` has the groups and checks, `js/views/records.js` the screen.

## How your data is protected

- Every record is encrypted with AES-GCM-256 before it's written to the browser's storage.
  The record's store and id are bound to it, so records can't be swapped around.
- One random key encrypts everything. That key is only ever stored wrapped (encrypted) by:
  your passphrase (PBKDF2-SHA-256, 600,000 rounds, random salt), your recovery key
  (160 random bits, shown once), and optionally a passkey on the device
  (Face ID, Touch ID or Windows Hello, through the WebAuthn PRF extension).
- A passphrase needs at least 12 characters, and easy ones (repeats, keyboard or alphabet runs,
  numbers alone, common passwords, one word with numbers) are turned away, since a backup file can be guessed at offline.
- The key lives only in memory while Bearings is unlocked. Locking, closing the app,
  or going unused for the chosen time clears it.
- Backups are the same encrypted records and wrapped keys, so a backup file is as
  safe as the device's own copy.
- If the passphrase and recovery key are both lost, the lock screen can restore a backup or erase
  the device. Neither one shows what's saved here.
- A record that can't be opened is left out and named on Today (`js/damage.js`), never sent or
  backed up. Sync looks for a good copy; bill reminders and Google wait until that's settled.
- The page's content security policy refuses scripts and styles from any other site, and
  connections to any but the sync server and Google. There are no analytics.
- Google Calendar sync, when it's on, keeps the Bearings calendar's events unencrypted in
  Google, like any Google calendar.
- Sync sends each record exactly as it's encrypted on the device. The server can see how
  many records there are and when they change, not what they say, and a device rejects
  any record that was altered. When two devices change the same thing, the later change wins.
- The sync server belongs to one Bearings. Devices prove they're that Bearings with a token
  derived from its key; the server keeps only a hash of it.
- A new device joins with a one-time code (16 characters, 10 minutes, 5 tries) from a linked
  device. The code brings the wrapped keys, which still need the passphrase or recovery key.
- With sync on, linked devices share one passphrase and one recovery key (`js/keys.js`). Changing
  either sends its newly wrapped copy to the others, and the later change wins. Face ID, Touch ID
  and Windows Hello stay on their own device.
- Those wrapped keys travel sealed once more, with a secret derived from Bearings' key that each
  linked device keeps. It lets a locked device look for a new passphrase before it unlocks, and
  nothing else; the server can't open that box, so it has nothing there to guess a passphrase
  against. A device that's offline, or hasn't been opened since it got this version, goes on
  opening with the old one until it next connects or is opened once.
- A new passphrase or recovery key doesn't change the key that encrypts the records. Backups made
  before still open with the old ones, and so would a copy of a device's storage taken before.
  So changing them doesn't cut off a lost or stolen device that was linked.
- Turning on Face ID or Windows Hello later asks for the passphrase first.
- Records removed from a backup file or from the browser's storage, or put back to an older copy,
  aren't noticed: each record is sealed on its own.
- Bank alerts count only when Gmail confirms the email came from the bank's own domain.
- Browsers keep every site at one address together, so nothing else should be published from the
  same GitHub account: its pages could read what Bearings keeps in the browser.

## The sync server

`server/` is a Cloudflare Worker with one Durable Object holding the encrypted records in
SQLite, on Cloudflare's free plan. Cloudflare deploys it from this repository (Workers Builds,
root directory `server`). `server/core.js` is what it does; `tools/sync_standin.py` is a
Python copy of it for local use, and the two have to stay in step. Its address is in
`js/config.js` and in `connect-src` in `index.html`. `tests.html?server=live` checks it, but
only while no Bearings uses it yet: it claims the server and then erases it.

If the passphrase and recovery key are lost on every device, nothing can prove it's the Bearings
that owns the server any more. Whoever owns the Cloudflare account can still take the server back:
Settings shows a code to add to the Worker as a secret named `RESET_CODE`, and with the same code
Bearings erases the server and starts it over. Each code works once. Without that secret, the
route does nothing. Deploys from this repository leave secrets alone.


## Notifications

Reminders come from the sync server, so they arrive while Bearings is closed (on a laptop,
while the browser is running; on an iPhone, once Bearings is on the home screen). Turn them on
per device in Settings; sync has to be on.

While Bearings is open and unlocked, it works out the next 14 days of reminders (`js/notify.js`)
and sends the list, replacing the last one, whenever something changes: the morning check-in,
1 hour before each event and time-sensitive task, once more 30 minutes after a time-sensitive
task's time ends if it isn't checked off, the morning before an unpaid bill is due, and the drift
check 3 days out (pushed back each time Bearings is opened). Each kind can be turned off.

Each reminder's words are a short nudge with no details, sealed with AES-GCM under a key the
devices share through sync, so the server holds only when each one is due. The service worker
keeps a copy of that key in its own small database (`bearings-notify`) to show the words.

The server (`server/core.js`, `server/push.js`) keeps each device's push address and the list,
and its Durable Object alarm sends what's due as Web Push (RFC 8291 encryption, RFC 8292 VAPID
with a key pair it makes for itself). A reminder goes out once; one more than an hour late is
dropped. It only sends to known push services (Google, Apple, Microsoft, Mozilla). The local
stand-in stores the list but sends nothing; `/sync/notify/peek` shows what it holds.
