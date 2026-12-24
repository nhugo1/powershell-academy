// Profile tab: stats, storage status, backup (3 paths), import, reset.
import { h, mount } from './dom.js';
import { banners } from './banners.js';
import {
  backupToText, downloadBackup, canShareFile, shareBackup, copyText,
  parseBackup, diffSummary, fmtDate, daysSince,
} from '../state/backup.js';
import { getPersisted, isStandalone } from '../state/persist.js';
import { APP_VERSION } from '../version.js';
import { toast } from './toast.js';
import { rankFor, currentStreak, streakAtRisk, BADGES, RANKS } from '../engine/gamify.js';

export async function renderProfile(view, ctx, [sub]) {
  const persisted = await getPersisted();

  const draw = () => {
    const s = ctx.store.get();
    const markBackedUp = (method) => ctx.store.update((st) => { st.backup.lastAt = Date.now(); st.backup.lastMethod = method; });
    const lastDays = daysSince(s.backup.lastAt);

    // ---- export ----
    const copyBox = h('div', { class: 'copy-box hidden' });
    const exportCard = h('section', { class: 'card', id: 'backup' },
      h('h2', {}, 'Back up progress'),
      h('p', { class: 'small' }, 'Last backed up: ',
        h('strong', {}, s.backup.lastAt ? `${fmtDate(s.backup.lastAt)} (${lastDays === 0 ? 'today' : lastDays + ' days ago'})` : 'never')),
      h('p', { class: 'muted small' }, 'Keep a copy somewhere safe (Notes, email to yourself, Files). Any of these three works; copy as text always works.'),
      h('div', { class: 'btn-col' },
        h('button', { class: 'btn', onclick: () => { downloadBackup(ctx.store.get()); markBackedUp('download'); ctx.toast('Backup file downloaded'); draw(); } },
          '1. Download backup file'),
        canShareFile() && h('button', { class: 'btn', onclick: async () => {
          try {
            if (await shareBackup(ctx.store.get())) { markBackedUp('share'); ctx.toast('Backup shared'); draw(); }
          } catch { ctx.toast('Sharing failed. Use copy as text instead.'); }
        } }, '2. Share backup file'),
        h('button', { class: 'btn', onclick: async () => {
          const text = backupToText(ctx.store.get());
          const ok = await copyText(text);
          // Always show the text too, so the learner can copy it by hand if needed.
          mount(copyBox,
            h('p', { class: 'small' }, ok
              ? 'Copied. Paste it into Notes or an email to yourself. The text is also below.'
              : 'Your browser blocked automatic copying. Tap in the box, Select All, then Copy.'),
            h('textarea', { class: 'mono', rows: 5, readonly: true, onfocus: (e) => e.target.select() }, text));
          copyBox.classList.remove('hidden');
          markBackedUp('copy');
          if (ok) ctx.toast('Progress copied');
        } }, (canShareFile() ? '3' : '2') + '. Copy progress as text')),
      copyBox);

    // ---- import ----
    const preview = h('div', { class: 'preview' });
    const pasteBox = h('textarea', {
      class: 'mono', rows: 4, placeholder: 'Paste backup text here',
      autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
    });
    const showPreview = (text) => {
      const r = parseBackup(text);
      if (!r.ok) {
        mount(preview, h('div', { class: 'banner danger' }, h('strong', {}, 'Cannot import. '), r.errors.slice(0, 5).join(' ')));
        return;
      }
      const rows = diffSummary(ctx.store.get(), r.state);
      mount(preview,
        h('h3', {}, 'Check before replacing'),
        r.exportedAt && h('p', { class: 'small muted' }, 'Backup made: ' + fmtDate(Date.parse(r.exportedAt))),
        h('table', { class: 'diff' },
          h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Now'), h('th', {}, 'Backup'))),
          h('tbody', {}, rows.map((row) => h('tr', {}, h('td', {}, row.label), h('td', {}, String(row.from)), h('td', {}, String(row.to)))))),
        h('p', { class: 'small' }, 'Importing replaces your current progress with the backup.'),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn ghost', onclick: () => mount(preview) }, 'Cancel'),
          h('button', { class: 'btn primary', onclick: () => {
            const res = ctx.store.replace(r.state);
            if (res.ok) { ctx.toast('Progress restored'); draw(); }
            else ctx.toast('Import failed: ' + res.error);
          } }, 'Replace my progress')));
    };
    const fileInput = h('input', {
      type: 'file', accept: '.json,application/json,text/plain', class: 'hidden',
      onchange: async (e) => {
        const f = e.target.files?.[0];
        if (f) { const text = await f.text(); pasteBox.value = text; showPreview(text); }
      },
    });
    const importCard = h('section', { class: 'card' },
      h('h2', {}, 'Restore from backup'),
      pasteBox,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => showPreview(pasteBox.value) }, 'Check pasted text'),
        h('button', { class: 'btn ghost', onclick: () => fileInput.click() }, 'Choose file…')),
      fileInput,
      preview);

    // ---- storage status ----
    const storageCard = h('section', { class: 'card' },
      h('h2', {}, 'Storage'),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Running as installed app'), h('dd', {}, isStandalone() ? 'Yes' : 'No (browser tab)'),
        h('dt', {}, 'Saving'), h('dd', {}, ctx.storageMode === 'local' ? 'On this device' : 'Not available: progress will be lost'),
        h('dt', {}, 'Persistent storage granted'),
        h('dd', {}, persisted === null ? 'Not supported by this browser' : persisted ? 'Yes' : 'No (this is normal)')),
      h('p', { class: 'muted small' },
        'Browsers can clear website data. On iPhone, a Home Screen app is safer than a Safari tab, and the two keep separate progress. Backups are the real safety net.'));

    // ---- reset ----
    const resetCard = h('section', { class: 'card' },
      h('h2', {}, 'Reset'),
      h('p', { class: 'small muted' }, 'Deletes this app\'s progress on this device. Nothing else is touched.'),
      h('button', { class: 'btn danger', onclick: () => {
        if (confirm('Delete all progress on this device? Back up first if you might want it.') &&
            confirm('Are you sure? This cannot be undone.')) {
          ctx.store.reset();
          ctx.toast('Progress reset');
          draw();
        }
      } }, 'Reset all progress'));

    mount(view,
      banners(ctx),
      h('h1', {}, 'Profile'),
      progressCards(s),
      exportCard, importCard, storageCard, resetCard,
      h('p', { class: 'muted small center' }, `PowerShell Academy ${APP_VERSION}`),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn ghost', type: 'button', onclick: checkForUpdate }, 'Check for updates')));

    if (sub === 'backup') document.getElementById('backup')?.scrollIntoView();
  };
  draw();
}

/** Rank, streak and badge cards. */
function progressCards(s) {
  const now = Date.now();
  const rank = rankFor(s.xp, s.stats?.grindXp || 0);
  const streak = currentStreak(s, now);
  const earned = BADGES.filter((b) => s.badges[b.id]);
  return [
    h('section', { class: 'card rank-card' },
      h('div', { class: 'rank-head' },
        h('div', {}, h('div', { class: 'muted small' }, 'Rank'), h('div', { class: 'rank-name' }, rank.name), h('div', { class: 'small muted' }, `Level ${rank.level}${rank.levelNext ? ` · next level at ${rank.levelNext} XP` : rank.levelHeld ? ' · level 20 comes with Sysadmin' : ' (top)'}`)),
        h('div', { class: 'rank-xp' }, h('span', { class: 'stat-num' }, String(s.xp)), h('span', { class: 'stat-label' }, ' XP'))),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(rank.progress * 100) },
        h('div', { class: 'progress-fill', style: `width:${rank.progress * 100}%` })),
      h('p', { class: 'small muted' }, !rank.next ? 'Top rank reached.'
        : rank.toNext > 0 ? `${rank.toNext} XP to ${rank.next.name}` : `Enough XP for ${rank.next.name}.`),
      rank.grindNeed > 0 && h('p', { class: 'small muted' },
        `${rank.next.name} also needs ${rank.grindNeed} XP from Daily drills and Reviews: ${rank.grindHave} so far` +
        (rank.grindLeft ? ` (${rank.grindLeft} to go; about ${Math.ceil(rank.grindLeft / 18)} full drills).` : '. Done.')),
      h('details', {}, h('summary', { class: 'small' }, 'All ranks'),
        h('ol', { class: 'rank-list small' }, RANKS.map((r, i) =>
          h('li', { class: i <= rank.index ? 'reached' : '' }, `${r.name} · ${r.xp} XP${r.grind ? ` + ${r.grind} XP from drills and reviews` : ''}`))))),
    h('section', { class: 'card stats' },
      h('div', { class: 'stat' }, h('span', { class: 'stat-num' }, String(streak)), h('span', { class: 'stat-label' }, 'Day streak')),
      h('div', { class: 'stat' }, h('span', { class: 'stat-num' }, String(s.streak.best)), h('span', { class: 'stat-label' }, 'Best streak')),
      h('div', { class: 'stat' }, h('span', { class: 'stat-num' }, `${earned.length}/${BADGES.length}`), h('span', { class: 'stat-label' }, 'Badges'))),
    h('p', { class: 'muted small' }, streakAtRisk(s, now)
      ? 'You missed yesterday. Do one thing today to keep your streak.'
      : 'Any lesson, quiz, ticket or review counts for the day. One missed day does not break the streak.'),
    h('section', { class: 'card' },
      h('h2', {}, 'Badges'),
      h('ul', { class: 'badges' }, BADGES.map((b) => {
        const got = s.badges[b.id];
        return h('li', { class: `badge ${got ? 'earned' : 'locked'}` },
          h('span', { class: 'badge-icon', 'aria-hidden': 'true' }, got ? b.icon : '🔒'),
          h('span', { class: 'badge-text' },
            h('strong', {}, b.name),
            h('span', { class: 'small muted' }, got ? `${b.desc} Earned ${new Date(got).toLocaleDateString()}.` : b.desc)));
      }))),
  ];
}

/** Ask the browser to look for a newer version. If one is found the "A new version is ready" message appears; progress is never touched. */
async function checkForUpdate() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) { toast(`Running ${APP_VERSION}. Updates need the installed or hosted app.`); return; }
    await reg.update();
    if (!reg.waiting && !reg.installing) toast(`You have the newest version (${APP_VERSION}).`);
    else toast('Found a newer version. Tap Update when it appears.');
  } catch { toast('Could not check. Are you online?'); }
}
