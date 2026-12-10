// School email: school mail forwarded to Gmail, where a filter labels it. Bearings counts the
// unread mail under that label and shows it on Today. No network or screen here (google.js asks
// Gmail; today.js shows it). Who sent each email and its subject are only kept in memory while
// Bearings is open, never saved.

export const SCHOOL_LABEL = 'School';
// For the Gmail filter's "Has the words": mail to the school address, or from the school.
export const SCHOOL_SEARCH = 'to:vandals.uidaho.edu OR from:uidaho.edu';
export const SHOW = 3; // emails listed on Today at most

// A label's name as the user typed it: trimmed, inner spaces kept, at most 80 characters.
export const cleanLabel = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);

// "Jane Doe" <jdoe@uidaho.edu> -> Jane Doe; a bare address stays as it is.
export function senderName(from) {
  const s = String(from || '').trim();
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(s);
  if (m) return m[1].trim() || m[2].trim();
  return s || 'Someone';
}

// The label in Gmail on the web. Gmail writes spaces in label links as +.
export const gmailLabelLink = (name) => `https://mail.google.com/mail/#label/${encodeURIComponent(cleanLabel(name)).replace(/%20/g, '+')}`;

export const unreadText = (n) => `${n} unread school email${n === 1 ? '' : 's'}`;
