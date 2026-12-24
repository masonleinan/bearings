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
saves the task does the same when you press Save, Mark done or Skip this one, and so does an event's when
you press Save. An event's form stops to ask when the day it was opened on isn't one of its days any more.
Every other form saves only what was changed in it, and Delete deletes the thing as it is by then
(`onTopOf` in `js/store.js`). The way back is held in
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
- A record and the note that it still has to be sent are written in one step, and each write first
  checks that the keys on the disk are the ones this tab opened. If Bearings was set up again or
  restored in another tab, nothing is written and the tab locks and says so. Open tabs tell each other
  which records changed (never what's in them) and read those from the disk.
- Bank alerts count only when Gmail confirms the email came from the bank's own domain.
- Browsers keep every site at one address together, so nothing else should be published from the
  same GitHub account: its pages could read what Bearings keeps in the browser.

## Updates

A new version is fetched whole or not at all (`sw.js`): its files have to add up to the number
`SUM`, so a dropped connection or a host that's partly behind changes nothing. A page's files all come from
that copy, so Bearings also opens when it's offline or the host answers with an error. The new version
takes over once every open page has loaded, and a page starts again with it while it's locked and nothing
is typed (`js/update.js`). Until then it goes on as the version it began with. A window that's asleep
can't answer, so it holds the new version up; Settings then says to close the others. When a device hasn't
room for two copies, the old one makes way (a page that's still loading then gets the rest of its files
from it first, or starts again), and without room for one Bearings runs from the network and
Settings says so. A copy the browser cleared is fetched again. If the browser gives errors for the copy, the
page comes from the network, all of it, and later versions still arrive.

After changing any file of the app, raise the number in `CACHE` for a release and run
`python tools/shell.py`, which writes `SUM`. Without that nobody would get the new version, so
`tools/check.py` fails when it's wrong. After merging two branches, run it again.

`js/format.js` has the number of the way things are saved. A device that meets a higher one, in the
settings, from the sync server or in another tab, has an older Bearings: it shows a line on every
screen, still opens and makes backups, and saves and sends nothing until it's updated. Backups and link
codes from a newer version are refused. Raise it only for a change that an older version would damage.

Before `FORMAT` is raised for the first time, or a passphrase's key is worked out in a new way
(`js/keys.js`), in this order:

1. The sync server that counts formats (`server/core.js`) is live.
2. Every device has been opened with a version past 39. Version 39 and older don't look at the number.
3. Only then the version with the higher number goes live.

With a server from before step 1, only the settings can say that there's a newer version, and they may
come after other records. A device takes in each page as it comes, so a long first sync goes on where a bad
connection cut it off, and stops when it gets to those settings. It sends nothing before it has seen every
page, so what's on the server stays as the newer version saved it.

While a device or a tab still has version 38 or 39, two things can go wrong that this version can't prevent:

- With three devices, one of them on 38 or 39, a setting changed on two of them can end up as the earlier of the two.
  When this version settles two changes it has to give the one that wins a later time, or they would undo it,
  and that time can beat a third change made in between. They would take anything added to tell them apart
  for one more setting. It ends once every device is past 39.
- A tab with one of those beside one with this version writes what it remembers over what's on the disk. This
  version keeps its own list of what to send, compares everything with the server once a day while that goes
  on, and saves a change again when that tab put an older copy over it, of a record or of a setting. But if the
  same record or setting is changed in both tabs, the last one to save it wins, and a change that it put an
  older copy over is lost if this version's tab was closed or locked before it noticed. What such a tab
  saved at the very moment it was closed goes out with that daily comparison.

If a newer version has to change the storage itself, a tab with this version lets go of it once nothing is
half typed there, and says so until then.

## The checks

`python tools/check.py` runs all of them, in about two minutes. It needs Python, Git and
Edge or Chrome, and nothing else. They run in a hidden browser with made-up data, and never touch your own Bearings,
the live site, the live sync server or Google. Only one run goes at a time on a small computer; another
one waits its turn. Before a version goes live, run it with everything committed: it notes the files that
passed, and the guard on pushing lets only those through.

    python tools/check.py                          everything
    python tools/check.py --part tests             one part: tests, standin, net or screens
    python tools/check.py --only "recovery key"    only what has these words in its name

| Part | Where | What it covers |
| --- | --- | --- |
| `tests` | `js/tests.js` | Plain logic: dates, repeats, money, merging, encryption, the sync server's rules, the content rules in `index.html`, and the lists that have to match each other |
| `standin` | `js/tests.js` | The same server rules, against `tools/sync_standin.py` |
| `net` | `checks/` | Whole pretend devices with their own storage: unlocking, tabs, backups, linking, sync with a bad connection or a server in trouble, and what versions 37 and 38 saved and sent (39 saves and sends the same as 38) |
| `screens` | `tools/screens.py` | The real screens, as a person uses them: setting up, locking, getting back in, backups, sync between two devices, being offline, and the change from the live version to this one |

What they can't show, so try these by hand on a real device before trusting a change to them:

- A real phone: Safari on an iPhone, the home screen app, the share sheet, the keyboard.
- Real Windows Hello or Face ID. The checks use a pretend reader.
- A notification arriving. They check when each is due and how it's sealed, not that one shows.
- The real sync server on Cloudflare. They run its code (`server/core.js`) in the browser, with its storage in
  memory.
- Google: signing in, the calendar, Gmail. Only what Bearings makes of the answers is checked.
- How it looks.

To add one, pick the cheapest place that shows the fault:

- A plain function: `eq('what should be true', got, expected)` in `js/tests.js`.
- Something about storage, tabs, sync or several devices: `check('what should be true', async (w) => { ... })`
  in the file in `checks/` it belongs to. `w.ready()` gives a device that's set up, `w.linked(a, 'b')` one
  linked to it, `w.server.fault` makes the server fail. `checks/kit.js` has the rest.
- Something only a screen shows: `@flow("what a person does")` on a function in `tools/screens.py`. Often a line
  in a walk that's there already is enough, and quicker.
- A rule of the server: change `server/core.js` and `tools/sync_standin.py` together. The checks run on both.

Then break the app on purpose in the way the check is for, see it fail, and take that out again. A check
nobody has seen fail may not check anything. Wait for something to be true, never for a stretch of time: `d.fire(ms)`
lets a device's timers go, `d.clock.off` moves its clock, and `d.until(...)` waits in a walk.

Each version that goes live leaves an example of what it saved in `checks/examples/`, made with
`python tools/check.py --example` and added to the list in `checks/older.js`. Every later version has to open it. Never change one that's there.

## The sync server

`server/` is a Cloudflare Worker with one Durable Object holding the encrypted records in
SQLite, on Cloudflare's free plan. Cloudflare deploys it from this repository (Workers Builds,
root directory `server`). `server/core.js` is what it does; `tools/sync_standin.py` is a
Python copy of it for local use, and the two have to stay in step. Its address is in
`js/config.js` and in `connect-src` in `index.html`. `tests.html?server=live` checks it, but
only while no Bearings uses it yet: it claims the server and then erases it.

If the server is put back to an earlier copy, each device notices on its next sync, because the last record
it read or sent is no longer where it was. It then reads everything again and sends what the server is missing.
The first sync after version 39 does the same once, because 39 and older could save a record without noting that it
had to be sent. What the server has already isn't sent, so that costs it reading only.
Changes go out in several requests when there are many or they're long. A record the server refuses
doesn't hold up the others: it stays on the list, is tried again after an hour, and Settings says one
item couldn't be sent. A setting nobody has changed never replaces one that was changed on another device.
The server also keeps the highest format number it has seen and turns away anything sent by a device with a
lower one. Devices work with a server from before that too, but see Updates before raising the number. A
number from the server isn't sealed, so a device believes it only for as long as the server says it.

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
