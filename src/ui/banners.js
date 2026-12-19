// Warning banners shown at the top of Learn and Profile.
import { h } from './dom.js';
import { needsBackupReminder, daysSince } from '../state/backup.js';

export function banners(ctx) {
  const s = ctx.store.get();
  const out = [];
  if (ctx.storageMode === 'memory') {
    out.push(h('div', { class: 'banner danger' },
      'This browser is not letting the app save. Progress will be lost when you close it. ',
      'Private browsing can cause this.'));
  }
  if (ctx.store.blockedReason()) {
    out.push(h('div', { class: 'banner danger' },
      'Your saved progress was made by a newer version of this app, so it was not loaded and will not be overwritten. ',
      'Close and reopen the app to update it.'));
  }
  if (needsBackupReminder(s)) {
    const d = daysSince(s.backup.lastAt);
    out.push(h('div', { class: 'banner warn' },
      d == null ? 'You have never backed up your progress. ' : `Last backup was ${d} days ago. `,
      h('a', { href: '#/profile/backup' }, 'Back up now')));
  }
  return out;
}
