// Which way of saving things this version knows. When a later version saves something in a way that
// this one would misread or spoil, it raises the number, and this one stops changing things until
// it's updated: it can still show what it has and make a backup.
//
// The number travels two ways: in the settings (so also in backups), and beside each pull and push for
// a sync server that keeps count of it. It isn't raised in the version that first knows a new way, but
// in a later one, once every device has had time to update.

export const FORMAT = 1;
export const formatOf = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 1);

const UPDATE = "Update this one first: reload this page while you're online";
const LOOK_ONLY = 'Another of your devices has a newer Bearings, so this one can only show things and make backups for now.';
export const BEHIND = `${LOOK_ONLY} ${UPDATE}.`;
// When the update is here already, but another tab keeps it from starting (update.js).
export const BEHIND_HELD = `${LOOK_ONLY} The update is ready: close your other Bearings tabs and windows, then reload this page.`;
export const madeByNewer = (what) => `${what} was made by a newer Bearings. ${UPDATE}, then try again.`;
