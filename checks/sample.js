// Made-up records in every shape real use leaves behind: every store, every kind, every field and
// every setting, with older shapes too. example.js puts them in an example, and older.js uses them to
// try two versions together.
//
// Nothing here is real, and every day and time in the records is fixed. Once an example is made from
// it, changing this file changes only the examples made afterwards.

const WORDS = 'The ferry leaves from the lower dock and the bakery opens at seven, so bring the blue folder and a spare pen. ';
const upTo = (n, start = '') => `${start}${WORDS.repeat(Math.ceil(n / WORDS.length))}`.slice(0, n).trim();
const HEBREW = 'לקנות חלב ולחם';
const ARABIC = 'موعد في المكتبة';
const FAMILY = '👩‍👩‍👧‍👦 🏳️‍🌈 👍🏽';

// A moment in December 2026 (or another month), the same everywhere.
const at = (day, min = 540, month = 12, year = 2026) => Date.UTC(year, month - 1, day, 0, min);

const task = (title, more = {}) => ({
  title, categoryId: null, minutes: 30, days: [], window: null, deadline: null, untilDone: false, timeSensitive: false, scheduled: null, doneAt: null, ...more,
});
const event = (title, date, start, end, more = {}) => ({ title, categoryId: null, repeat: 'once', date, start, end, overlapOk: false, exceptions: {}, ...more });
const series = (title, repeat, startDate, start, end, more = {}) => ({ title, categoryId: null, repeat, startDate, start, end, overlapOk: false, exceptions: {}, ...more });

export async function fill(d) {
  const { store } = d;
  const { save, saveMany, saveSettings, stableId, uid } = store;
  const undo = async (work) => store.revert((await store.recordChanges(work)).changes);

  /* ---------- Categories ---------- */

  const cat = Object.fromEntries(store.live('categories').map((c) => [c.name, c]));
  const work = cat.Work.id;
  const bills = cat.Bills.id;
  await save('categories', { ...cat.Social, name: 'Friends & family 🎲' });
  const [study, gone] = await saveMany('categories', [
    { id: uid(), name: 'Study', color: 'pink', createdAt: at(1) },
    { id: uid(), name: 'An idea that passed', color: 'yellow', createdAt: at(1, 541) },
    { id: uid(), name: ARABIC, color: 'yellow', createdAt: at(1, 542) },
  ]);
  await store.remove('categories', gone.id);
  await undo(() => save('categories', { id: uid(), name: 'New category', color: 'blue' }));

  /* ---------- Events ---------- */

  const shift = uid();
  const dropped = uid();
  const fromGoogle = 'madeupgoogleid0001';
  const googleSeries = 'madeupgoogleid0002';
  await saveMany('events', [
    event('Dentist', '2026-12-14', 600, 645, { categoryId: cat.Health.id, createdAt: at(2) }),
    event('Coffee with Sam', '2026-12-15', 1020, 1080, { overlapOk: true, typed: 'coffee with Sam tuesday 5pm for an hour' }),
    event('All of the evening', '2026-12-16', 1080, 1440),
    event('Just after midnight', '2026-12-17', 0, 15),
    event(HEBREW, '2026-12-18', 720, 780),
    event(FAMILY, '2026-12-19', 780, 840),
    event(upTo(200), '2026-12-20', 540, 555),
    event('Moved out of the library', '2027-01-04', 540, 600, { categoryId: gone.id }), // its category is deleted
    series('Shift', { unit: 'week', every: 1, until: null, days: [1, 3, 5] }, '2026-12-07', 840, 1320, {
      id: shift,
      categoryId: work,
      exceptions: {
        '2026-12-09': { cancelled: true },
        '2026-12-11': { title: 'Shift, front desk', start: 900 },
        '2026-12-14': { categoryId: null, end: 1260 },
        '2026-12-16': { title: 'Shift', categoryId: work, start: 840, end: 1320 }, // older ones kept every field
        '2026-12-21': { cancelled: true },
      },
    }),
    event('Shift', '2026-12-10', 600, 900, { categoryId: work, from: shift }), // the 9th, moved to the 10th
    // From before rules were kept as an object.
    { title: 'Choir', categoryId: null, repeat: 'weekly', days: [2, 4], startDate: '2026-11-03', start: 1110, end: 1200, exceptions: { '2026-12-24': { cancelled: true } }, createdAt: at(3, 540, 11) },
    series('Water the ferns', { unit: 'day', every: 3, until: '2027-01-31' }, '2026-12-01', 480, 490),
    series('Book club', { unit: 'week', every: 2, until: null, days: [0] }, '2026-12-06', 960, 1080),
    series('Rent talk', { unit: 'month', every: 1, until: null, monthBy: 'date' }, '2026-12-31', 1140, 1170),
    series('Community board', { unit: 'month', every: 2, until: null, monthBy: 'nth' }, '2026-12-08', 1080, 1140),
    series('Last Friday lunch', { unit: 'month', every: 1, until: null, monthBy: 'last' }, '2026-12-25', 720, 780, { typed: 'lunch last friday every month at noon' }),
    series('An old friend’s birthday', { unit: 'year', every: 1, until: null }, '2024-02-29', 540, 600),
    {
      id: await stableId('gcal', fromGoogle), gid: fromGoogle, title: 'Added in Google', categoryId: null, overlapOk: true, repeat: 'once',
      date: '2026-12-22', start: 660, end: 720, exceptions: {}, deleted: false,
    },
    {
      id: await stableId('gcal', googleSeries), gid: googleSeries, title: 'Swim', categoryId: cat.Health.id, overlapOk: true,
      repeat: { unit: 'week', every: 1, until: '2027-03-01', days: [6] }, startDate: '2026-12-05', start: 480, end: 540, deleted: false,
      exceptions: { '2026-12-12': { cancelled: true, moved: true }, '2026-12-19': { title: 'Swim, short', start: 480, end: 510, categoryId: null } },
    },
    series('A class that ended', { unit: 'week', every: 1, until: null, days: [2] }, '2026-10-06', 600, 660, { id: dropped, exceptions: { '2026-11-10': { cancelled: true } } }),
    event('A class that ended', '2026-11-11', 600, 660, { from: dropped }),
  ]);
  await store.remove('events', dropped);
  await store.remove('events', store.state.events.find((e) => e.from === dropped).id);
  await undo(() => save('events', event('Typed by mistake', '2026-12-23', 540, 600)));

  /* ---------- Magnetism, plans and Records ---------- */

  const [root, center, principle, practice, open, ism, thinker, out] = Array.from({ length: 8 }, uid);
  const piece = (id, layer, status, name, more = {}) => ({
    id, kind: 'framework', layer, status, name, meaning: `What "${name}" says, in a line.`, why: '', inLife: '', restsOn: [], conflictsWith: [], sourceIds: [], strainCats: [], ...more,
  });
  const [five, year, month, finished] = Array.from({ length: 4 }, uid);
  const plan = (id, horizon, period, title, more = {}) => ({
    id, kind: 'plan', horizon, title, period, done: '', parentId: null, frameworkIds: [], status: 'active', closedAt: null, checkedAt: at(5), ...more,
  });
  await saveMany('life', [
    { id: await stableId('about', 'now'), kind: 'about', section: 'now', text: upTo(4000, `Right now. ${FAMILY}\n\n${HEBREW}\n${ARABIC}\n\n`), deleted: false },
    { id: await stableId('about', 'strengths'), kind: 'about', section: 'strengths', text: 'Lists.\n\nTurning up on time.', deleted: false },
    { id: await stableId('about', 'matters'), kind: 'about', section: 'matters', text: '<b>Not bold</b> & "quoted" \\ back\tslash \u0000 nothing', deleted: false },
    { id: await stableId('about', 'struggles'), kind: 'about', section: 'struggles', text: 'Taken back out.', deleted: true },
    piece(root, 'root', 'adopted', 'Measure twice', { why: 'A made-up reason.', inLife: 'A made-up habit.' }),
    piece(uid(), 'theology', 'trying', 'The sample view of the sky', { restsOn: [root], sourceIds: [ism, thinker], changedAt: at(4) }),
    piece(center, 'center', 'adopted', 'A tidy workbench', { restsOn: [root] }),
    piece(principle, 'principles', 'adopted', 'Return what you borrow', { restsOn: [root, center], conflictsWith: [out], strainCats: ['mc-9', 'mc-5'] }),
    piece(practice, 'practices', 'trying', 'Ten minutes of sweeping', { restsOn: [principle], sourceIds: [ism] }),
    piece(open, 'principles', 'open', 'Is a borrowed ladder still a ladder?', { meaning: '' }),
    piece(ism, 'ism', 'adopted', 'Workbenchism'),
    piece(thinker, 'perspective', 'adopted', 'The Clockmaker (invented)'),
    piece(out, 'practices', 'retired', 'Sweep twice a day', { retiredReason: 'It conflicts with another piece: too much sweeping', retiredAt: at(9), retiredFrom: 'trying', changedAt: at(9) }),
    piece(uid(), 'center', 'adopted', 'Deleted piece', { deleted: true }),
    // From before layers: told apart by type, with no status.
    { kind: 'framework', type: 'belief', name: 'An older sample belief', meaning: 'Kept as it was.', why: '', inLife: '', createdAt: at(10, 540, 10) },
    { kind: 'framework', type: 'moral', name: 'An older sample moral', meaning: 'Kept as it was.', why: '', inLife: '', createdAt: at(11, 540, 10) },
    { kind: 'framework', type: 'ism', name: 'An older sample ism', meaning: 'Kept as it was.', createdAt: at(12, 540, 10) },
    { kind: 'framework', type: 'perspective', name: 'An older sample perspective', meaning: 'Kept as it was.', createdAt: at(13, 540, 10) },
    plan(five, '5y', '2031', 'A workshop of my own', { done: 'A door with a key.\nA bench by the window.', frameworkIds: [center] }),
    plan(year, '1y', '2027', 'Learn to make a chair', { parentId: five, frameworkIds: [center, practice] }),
    plan(month, '1m', '2026-12', 'Sand the seat', { parentId: year, frameworkIds: [out] }),
    plan(finished, '1m', '2026-11', 'Buy the wood', { parentId: year, status: 'done', closedAt: at(28, 540, 11) }),
    plan(uid(), '1y', '2026', 'Build a boat', { status: 'dropped', closedAt: at(1), deleted: false }),
    { kind: 'plan', horizon: '1m', title: 'A plan from before statuses', done: '', period: '2026-10', parentId: null, frameworkIds: [] },
    { kind: 'test', situation: 'A neighbour asks for the ladder on a sweeping day.', decision: 'Lend it, sweep later.', marks: { [principle]: 'fits', [practice]: 'strains' } },
    { kind: 'test', situation: 'A test case thrown away', decision: '', marks: { [root]: 'fits' }, deleted: true },
    { kind: 'reflection', week: '2026-12-07', pieceId: open, note: upTo(2000, 'Still thinking. '), skipped: false },
    { kind: 'reflection', week: '2026-12-14', pieceId: open, note: '', skipped: true },
    { kind: 'reflection', week: '2026-11-30', pieceId: open, note: 'Deleted again.', skipped: false, deleted: true },
    ...(await Promise.all([
      ['personal', { name: 'Alex Example', other: 'A. Sample', dob: '1990-01-02', pob: 'Sampletown', citizen: 'Exampleland', height: '170 cm', weight: '65 kg', eyes: 'Brown', hair: 'Gray' }, 'Made up.'],
      ['contact', { phone: '555-0100', email: 'alex@mail.example', address: '1 Example Street\nSampletown' }, ''],
    ].map(async ([group, fields, notes]) => ({ id: await stableId('record', group), kind: 'record', group, fields, notes, from: null, to: null, deleted: false })))),
    ...[
      ['ids', { kind: 'Library card', number: 'SAMPLE-0001', issuer: 'Sampletown Library', issued: '2024-01-02', expires: '2028-01-02' }],
      ['addresses', { address: '1 Example Street\nSampletown', contact: 'Robin Sample, 555-0101' }, '2023-08', null],
      ['addresses', { address: '2 Example Street' }, '2020-01', '2023-07'],
      ['education', { school: 'Example School', program: 'Woodwork', credits: '12', address: '3 Example Street' }, '2021-09', '2023-06'],
      ['work', { employer: 'Example Bakery', title: 'Baker', supervisor: 'Kim Sample', phone: '555-0102', address: '4 Example Street', left: 'Moved' }, '2022-02', '2024-05'],
      ['people', { name: 'Robin Sample', relation: 'Friend', phone: '555-0101', email: 'robin@mail.example', address: '5 Example Street', dob: '1991-03-04', known: '2015-06' }],
      ['health', { item: 'Example allergy', details: 'Invented feathers', when: '2019-04' }],
      ['vehicles', { vehicle: '2010 Example Wagon', plate: 'SMPL 01', vin: 'SAMPLEVIN00000001', insurer: 'Example Insurance', policy: 'SAMPLE-0002' }],
    ].map(([group, fields, from = null, to = null]) => ({ kind: 'record', group, fields, notes: '', from, to, deleted: false })),
    { kind: 'record', group: 'people', fields: { name: 'Nobody Now' }, notes: '', from: null, to: null, deleted: true },
  ]);

  /* ---------- Money ---------- */

  const [checking, card, savings, cash, loan, other, closed] = Array.from({ length: 7 }, uid);
  const account = (id, name, kind, balance, more = {}) => ({ id, name, kind, balance, lastImportAt: null, fileKeys: [], csv: null, ...more });
  await saveMany('accounts', [
    account(checking, 'Example Checking', 'checking', { amount: 123456, asOf: '2026-12-10', by: 'file', setAt: at(10) }, { lastImportAt: at(10), fileKeys: [await stableId('file', 'sample-1')], createdAt: at(1) }),
    account(card, 'Example Card', 'card', { amount: -20512, asOf: '2026-12-09', by: 'file', setAt: at(10) }, {
      lastImportAt: at(10, 545),
      csv: { sig: 'date|description|amount|balance', map: { date: 0, desc: 1, amount: 2, out: -1, in: -1, balance: 3, mode: 'amount', flip: true } },
    }),
    account(savings, 'Example Savings', 'savings', { amount: 500000, asOf: '2026-12-01', by: 'hand', setAt: at(1) }),
    account(cash, 'Cash', 'cash', { amount: 4000, asOf: '2026-12-01', by: 'hand', setAt: at(1) }, { countedAt: '2026-12-08' }),
    account(loan, 'Example Loan', 'loan', null),
    account(other, 'Gift card 🎁', 'other', { amount: 0, asOf: '2026-12-02', by: 'hand', setAt: at(2) }, {
      csv: { sig: 'posted date|details|money out|money in', map: { date: 0, desc: 1, amount: -1, out: 2, in: 3, balance: -1, mode: 'split', flip: false } },
    }),
    account(closed, 'Closed account', 'savings', null, { deleted: true }),
  ]);

  const own = uid();
  const inFile = (text) => stableId('tx', text);
  const txn = (id, accountId, date, amount, description, source, more = {}) => ({ id, accountId, date, amount, description, source, categoryId: null, note: '', ...(source === 'hand' ? { sortedBy: null } : { importedAt: at(10) }), ...more });
  const sorted = (categoryId, sortedBy = 'rule') => ({ categoryId, sortedBy, otherAccountId: null });
  const buy = await inFile(`${checking}|ofx|1`);
  const toSavings = await inFile(`${checking}|ofx|2`);
  const inSavings = await inFile(`pair|${toSavings}`);
  const toCard = await inFile(`${checking}|ofx|3`);
  const onCard = await inFile(`${card}|2026-12-05|20000|payment thank you|1`);
  const alert = await stableId('alert', 'sample-mail-1');
  const phone = await inFile(`${checking}|ofx|5`);
  const pair = (id, otherAccountId) => ({ categoryId: 'mc-2', sortedBy: 'pair', pairId: id, otherAccountId });
  await saveMany('transactions', [
    txn(buy, checking, '2026-12-03', -4210, 'EXAMPLE MARKET #12', 'ofx', sorted('mc-4')),
    txn(toSavings, checking, '2026-12-04', -10000, 'TRANSFER TO SAVINGS', 'ofx', pair(inSavings, savings)),
    { id: inSavings, accountId: savings, date: '2026-12-04', amount: 10000, description: 'Transfer from Example Checking', source: 'auto', note: '', ...pair(toSavings, checking) },
    txn(toCard, checking, '2026-12-05', -20000, 'CARD PAYMENT', 'ofx', pair(onCard, card)),
    txn(onCard, card, '2026-12-05', 20000, 'PAYMENT THANK YOU', 'csv', pair(toCard, checking)),
    txn(phone, checking, '2026-12-06', -4500, 'EXAMPLE PHONE CO DEC', 'ofx', { ...sorted('mc-7', 'hand'), note: 'The December one' }),
    txn(await inFile(`${checking}|ofx|6`), checking, '2026-11-06', -4500, 'EXAMPLE PHONE CO NOV', 'ofx', sorted('mc-7')),
    txn(await inFile(`${checking}|ofx|7`), checking, '2026-12-07', 90000, 'EXAMPLE BAKERY PAYROLL', 'ofx', sorted('mc-1')),
    txn(await inFile(`${checking}|ofx|8`), checking, '2026-12-08', -6000, 'ATM WITHDRAWAL', 'ofx', { categoryId: 'mc-2', sortedBy: 'rule', otherAccountId: cash }),
    // Two alike on one day, told apart by their order in the file.
    ...(await Promise.all([1, 2].map(async (n) => txn(await inFile(`${card}|2026-12-06|-350|bus|${n}`), card, '2026-12-06', -350, 'BUS', 'csv')))),
    txn(await inFile(`${card}|2026-12-08|1999|example shop refund|1`), card, '2026-12-08', 1999, 'EXAMPLE SHOP REFUND', 'csv', sorted('mc-9', 'hand')),
    // An email alert, and the bank's own copy that took its place.
    { ...txn(alert, card, '2026-12-07', -1250, 'EXAMPLE CAFE', 'alert', { ...sorted('mc-5', 'hand'), note: 'With Sam' }), deleted: true },
    txn(await inFile(`${card}|2026-12-08|-1250|example cafe|1`), card, '2026-12-08', -1250, 'EXAMPLE CAFE', 'csv', { ...sorted('mc-5', 'hand'), note: 'With Sam', replacedAlert: alert }),
    txn(await stableId('alert', 'sample-mail-2'), card, '2026-12-10', -899, 'EXAMPLE STREAMING', 'alert'),
    { id: own, accountId: cash, date: '2026-12-05', amount: -700, description: `${ARABIC} ☕`, source: 'hand', categoryId: 'mc-12', sortedBy: 'hand', note: '' },
    { accountId: cash, date: '2026-12-08', amount: -1300, source: 'count', note: '', description: 'Cash spent (from counting)', categoryId: 'mc-12', sortedBy: 'hand' },
    { accountId: cash, date: '2026-12-08', amount: 50, source: 'count', note: '', description: 'More cash than expected (from counting)', categoryId: null, sortedBy: null },
    { accountId: cash, date: '2026-12-07', amount: 4500, description: 'Tips', source: 'hand', note: '', categoryId: 'mc-13', sortedBy: 'hand', shiftKey: `${shift}|2026-12-07` },
    { accountId: checking, date: '2026-12-02', amount: 2000, description: 'Tips', source: 'hand', note: '', categoryId: 'mc-13', sortedBy: 'hand' },
    { accountId: checking, date: '2026-12-02', amount: -2500, description: 'Looks like a transfer, but is not', source: 'hand', note: upTo(300), categoryId: 'mc-11', sortedBy: 'hand', otherAccountId: null, noPair: true, pairId: null },
    { accountId: closed, date: '2026-01-02', amount: 1, description: 'Interest', source: 'hand', note: '', categoryId: null, sortedBy: null, deleted: true },
  ]);
  await undo(async () => {
    await save('transactions', txn(await inFile(`${checking}|ofx|99`), checking, '2026-12-09', -100, 'IMPORT THAT WAS UNDONE', 'ofx'));
  });

  await saveMany('moneyCats', [
    { id: 'mc-1', name: 'Pay', kind: 'income', order: 0, budgets: {} },
    { id: 'mc-4', name: 'Groceries', kind: 'spend', order: 1, budgets: { '2026-11': 40000, '2026-12': 38000, '2027-01': 40000 } },
    { id: 'mc-5', name: 'Eating out', kind: 'spend', order: 2, budgets: { '2026-10': 9000, '2026-12': null } },
    { id: 'mc-10', name: 'Fun', kind: 'spend', budgets: {}, deleted: true },
    { id: uid(), name: 'Wood and glue 🪵', kind: 'spend', order: 3, budgets: { '2026-12': 0 } },
  ]);

  const rule = async (key, categoryId, more = {}) => ({ id: await stableId('rule', key), key, categoryId, otherAccountId: null, deleted: false, ...more });
  await saveMany('moneyRules', [
    await rule('example market', 'mc-4'),
    await rule('transfer to savings', 'mc-2', { otherAccountId: savings }),
    await rule('example phone co dec', 'mc-7'),
    await rule('example bakery payroll', 'mc-1'),
    await rule('example shop', 'mc-9', { deleted: true }),
  ]);

  const [phoneBill, trip, gift, table] = Array.from({ length: 4 }, uid);
  const every = (unit, n = 1) => ({ unit, every: n, until: null });
  await saveMany('moneyPlans', [
    { id: phoneBill, kind: 'bill', name: 'Phone', amount: 4500, varies: false, repeat: every('month'), from: '2026-11-06', key: 'example phone co' },
    { kind: 'bill', name: 'Heating', amount: 8000, varies: true, repeat: every('month', 3), from: '2026-12-28', key: '' },
    { kind: 'bill', name: 'Domain name', amount: 1500, varies: false, repeat: every('year'), from: '2026-02-28', key: 'example registrar' },
    { id: await stableId('bill', 'example streaming'), kind: 'bill', name: 'Streaming', amount: 899, varies: false, repeat: every('month'), from: '2026-12-10', key: 'example streaming', deleted: false },
    { kind: 'bill', name: 'A bill that ended', amount: 100, varies: false, repeat: every('week', 2), from: '2026-10-02', key: '', deleted: true },
    { id: trip, kind: 'planned', name: 'Train to the coast', amount: 12000, date: '2027-03-15', from: '2026-12', doneAt: null, taken: 1500, takenIn: '2026-12', planIds: [] },
    { id: gift, kind: 'planned', name: 'Gifts', amount: 6000, date: '2026-12-20', from: '2026-10', doneAt: at(12), paidByTask: true },
    { kind: 'planned', name: 'New glasses', amount: 15000, date: '2026-11-15', from: '2026-09', doneAt: at(14, 540, 11), paidByTask: false },
    { id: table, kind: 'planned', name: 'Saw', amount: 9000, date: '2027-02-04', from: '2026-12', weekly: 1000, start: '2026-12-10', doneAt: null },
    { kind: 'goal', name: 'Rainy day', target: 1000000, accountId: savings, share: 60, by: '2027-12', planIds: [five] },
    { kind: 'goal', name: 'A better bench', target: 80000, accountId: savings, share: null, by: null },
    { kind: 'goal', name: 'A goal given up', target: 1, accountId: closed, share: null, by: null, deleted: true },
    { id: await stableId('notbill', 'bus'), kind: 'notBill', key: 'bus', deleted: false },
    { id: await stableId('notips', `${shift}|2026-12-11`), kind: 'noTips', key: `${shift}|2026-12-11` },
  ]);

  /* ---------- Tasks ---------- */

  const weekly = (days, more = {}) => ({ unit: 'week', every: 1, until: null, days, after: 'schedule', ...more });
  const [sweep, laundry, skipped] = Array.from({ length: 3 }, uid);
  const next = (id) => stableId('task', `${id}|next`);
  const due = async (key, title, date, more = {}) => task(title, { id: await stableId('task', key), categoryId: bills, minutes: 10, deadline: { date, min: null }, untilDone: true, repeat: null, on: '2026-12-04', reminderKey: key, ...more });
  await saveMany('tasks', [
    task('Buy stamps', { categoryId: cat.Errands.id, createdAt: at(1) }),
    task('Any day but Sunday', { days: [1, 2, 3, 4, 5, 6], minutes: 15, repeat: null, on: null, repeatFrom: null, overlapOk: false }),
    task('Call the library', { window: { start: 540, end: 1020 }, minutes: 10, timeSensitive: true }),
    task('Late window', { window: { start: 1200, end: 1440 } }),
    task('Hand in the form', { categoryId: study.id, deadline: { date: '2026-12-18', min: 1020 }, minutes: 120 }),
    task('Finish the shelf', { deadline: { date: '2026-12-30', min: null }, untilDone: true, planIds: [month, year] }),
    task('Pick up the parcel', { scheduled: { date: '2026-12-15', start: 615 }, overlapOk: true, typed: 'pick up the parcel tuesday 10:15' }),
    task('Something done', { doneAt: at(9, 700), nextId: null }),
    task('Something deleted', { deleted: true }),
    task(HEBREW),
    task(FAMILY, { minutes: 5 }),
    task(upTo(200), { minutes: 480 }),
    task('No category any more', { categoryId: gone.id }),
    task('Buy a lamp', { on: '2026-12-24', repeat: null }),
    task('Download bank files for Bearings', { categoryId: bills, minutes: 15, repeat: { unit: 'week', every: 1, until: null, after: 'done' }, on: '2026-12-12' }),
    // A repeating task checked off, and the copy that came up next.
    task('Sweep', { id: sweep, categoryId: cat.Home.id, minutes: 10, repeat: weekly([1, 4]), on: '2026-12-07', repeatFrom: '2026-11-02', pieceIds: [practice], doneAt: at(7, 1100), nextId: await next(sweep) }),
    task('Sweep', { id: await next(sweep), categoryId: cat.Home.id, minutes: 10, repeat: weekly([1, 4]), on: '2026-12-10', repeatFrom: '2026-11-02', pieceIds: [practice] }),
    // Skipped once, and put back on the list after its next copy had come up.
    task('Stretch', { id: skipped, repeat: weekly([0, 1, 2, 3, 4, 5, 6]), on: '2026-12-09', repeatFrom: '2026-12-01', deleted: true, skippedOn: '2026-12-09' }),
    task('Laundry', { id: laundry, repeat: { unit: 'day', every: 10, until: null, after: 'done' }, on: '2026-12-05', repeatFrom: '2026-12-05', nextId: await next(laundry) }),
    task('Laundry', { id: await next(laundry), repeat: { unit: 'day', every: 10, until: null, after: 'done' }, on: '2026-12-15', repeatFrom: '2026-12-15', deleted: true }),
    task('Back up the photos', { repeat: { unit: 'month', every: 1, until: null, monthBy: 'date', after: 'schedule' }, on: '2027-02-28', repeatFrom: '2026-12-31' }),
    task('Clean the filter', { repeat: { unit: 'month', every: 6, until: '2028-12-31', monthBy: 'last', after: 'schedule' }, on: '2026-12-29', repeatFrom: '2026-12-29', deadline: { date: '2026-12-31', min: null } }),
    task('Renew the library card', { repeat: { unit: 'year', every: 2, until: null, after: 'schedule' }, on: '2028-01-02', repeatFrom: '2028-01-02', scheduled: null }),
    // Reminders for bills and planned expenses, in each way they end.
    await due(`bill|${phoneBill}|2026-12-06`, 'Pay Phone', '2026-12-06', { doneAt: at(6, 800), autoChecked: true, paidBy: phone }),
    await due(`plan|${gift}`, 'Pay Gifts', '2026-12-20', { doneAt: at(12), autoChecked: false }),
    await due(`plan|${trip}`, 'Pay Train to the coast', '2027-03-15', { deleted: true, autoRemoved: true }),
  ]);
  await undo(() => save('tasks', task('Checked by mistake')));

  /* ---------- Settings ---------- */

  await saveSettings({ checkIn: 390, lockAfter: 30, overlapWarnings: false });
  await saveSettings({
    schoolDays: [['2026-12-19', '2027-01-03', 'Sample break'], ['2027-04-05', '2027-04-05', 'Closed 🌧️']],
    notifyKey: 'c2FtcGxlIGtleSBvbmx5LCBmb3IgdGhlIGNoZWNrcyE=',
    notifyOn: true,
    notifyKinds: { checkIn: false, events: true, tasks: true, bills: true, drift: false },
  });
  await saveSettings({
    google: {
      on: true, calendarId: 'made-up-calendar@calendar.example', granted: ['made-up-permission'],
      alerts: { on: true, accounts: { 'bank.example': checking, 'card.example': card, 'unused.example': '' }, since: '2026-12-01' },
      school: { on: false, label: 'Sample label' },
    },
  });
  await saveSettings({ lastBackupAt: at(10, 600) });
  return { shift, study: study.id, buy, sweep, table, principle, card };
}

// Something new, something changed and something deleted in every store (as far as it has any), and one
// setting. Returns the records as they were given to the app: { store: [record] }. skip: how many of a
// store's oldest records to leave alone, so two devices can each change some of their own.
export async function change(d, tag, setting, skip = 0) {
  const { store } = d;
  const given = {};
  const fresh = {
    categories: { name: `New ${tag}`, color: 'teal' },
    tasks: task(`New ${tag}`),
    events: event(`New ${tag}`, '2026-12-27', 600, 660),
    accounts: { name: `New ${tag}`, kind: 'other', balance: null, lastImportAt: null, fileKeys: [], csv: null },
    transactions: { accountId: 'none', date: '2026-12-27', amount: -100, description: `New ${tag}`, source: 'hand', categoryId: null, sortedBy: null, note: '' },
    moneyCats: { name: `New ${tag}`, kind: 'spend', order: 90, budgets: {} },
    moneyRules: { key: `new ${tag}`, categoryId: 'mc-9', otherAccountId: null, deleted: false },
    moneyPlans: { kind: 'planned', name: `New ${tag}`, amount: 100, date: '2027-01-15', from: '2026-12', doneAt: null },
    life: { kind: 'test', situation: `New ${tag}`, decision: '', marks: {} },
  };
  for (const [s, rec] of Object.entries(fresh)) {
    const [edit, drop] = store.live(s).slice(skip);
    given[s] = [{ ...rec, id: `${tag}-${s}` }, ...(edit ? [{ ...edit, changedBy: tag }] : []), ...(drop ? [{ ...drop, deleted: true }] : [])];
    for (const r of given[s]) await store.save(s, r);
  }
  await store.saveSettings(setting);
  return given;
}
