// The line on Today and in Settings when a new passphrase or recovery key came in from another device.

import { keyNews, dropNews } from '../store.js';
import { newsLine } from '../keys.js';
import { onAction, esc, rerender } from '../ui.js';
import { fmtLong, toKey } from '../dates.js';

export const newsDay = (at) => fmtLong(toKey(new Date(at)));

export function keyNewsNote() {
  const news = keyNews();
  const text = newsLine(news, newsDay);
  if (!text) return '';
  return `<div class="link-line" role="status"><span>${esc(text)}</span>
    ${news.pass ? '<button class="btn" data-action="set-pass">Change it again...</button>' : ''}
    <button class="btn" data-action="key-news-ok">OK</button></div>`;
}

onAction('key-news-ok', async () => {
  await dropNews();
  rerender();
});
