/**
 * Dashboard rendering. Every figure is fetched from the database API —
 * nothing is hardcoded.
 */

import { api } from './api.js';
import {
  appReady,
  session,
  recentlyViewed,
  favourites,
  forgetBookmark,
  initialsOf,
} from './app.js';
import { escapeHtml, formatDateTime, formatNumber, toast } from './ui.js';

const DIVISION_COLORS = { A: '#3478D4', B: '#7C5CE6', C: '#21966B' };
const DIVISION_CLASS = { A: 'badge-a', B: 'badge-b', C: 'badge-c' };
const ACTIVITY_ICON = {
  create: 'plus',
  update: 'edit',
  delete: 'trash',
  import: 'download',
  report: 'download',
  backup: 'database',
  login: 'lock',
  logout: 'logout',
};

const el = {
  welcomeName: document.getElementById('welcomeName'),
  welcomeCount: document.getElementById('welcomeCount'),
  welcomeBatches: document.getElementById('welcomeBatches'),
  welcomeDatabase: document.getElementById('welcomeDatabase'),
  statTotal: document.getElementById('statTotal'),
  footTotal: document.getElementById('footTotal'),
  statDivision: {
    A: document.getElementById('statDivisionA'),
    B: document.getElementById('statDivisionB'),
    C: document.getElementById('statDivisionC'),
  },
  footDivision: {
    A: document.getElementById('footDivisionA'),
    B: document.getElementById('footDivisionB'),
    C: document.getElementById('footDivisionC'),
  },
  barDivision: {
    A: document.getElementById('barDivisionA'),
    B: document.getElementById('barDivisionB'),
    C: document.getElementById('barDivisionC'),
  },
  statBatches: document.getElementById('statBatches'),
  statRecent: document.getElementById('statRecent'),
  footRecent: document.getElementById('footRecent'),
  batchPill: document.getElementById('batchPill'),
  batchChart: document.getElementById('batchChart'),
  batchAxis: document.getElementById('batchAxis'),
  donut: document.getElementById('donut'),
  donutTotal: document.getElementById('donutTotal'),
  legend: document.getElementById('divisionLegend'),
  recentList: document.getElementById('recentList'),
  recentPanel: document.getElementById('recentPanel'),
  updatedList: document.getElementById('updatedList'),
  updatedPanel: document.getElementById('updatedPanel'),
  activityList: document.getElementById('activityList'),
  activityPill: document.getElementById('activityPill'),
  compare: document.getElementById('divisionCompare'),
  matrixBody: document.getElementById('matrixBody'),
  matrixPill: document.getElementById('matrixPill'),
  quickFilters: document.getElementById('quickFilters'),
  favourites: document.getElementById('favouriteRows'),
  viewed: document.getElementById('viewedRows'),
  status: document.getElementById('databaseStatus'),
  refreshStatus: document.getElementById('refreshStatus'),
  error: document.getElementById('dashboardError'),
  retry: document.getElementById('retryStats'),
};

const setText = (node, value) => { if (node) node.textContent = value; };

/* ------------------------------------------------------------------ */
/* Stat cards                                                          */
/* ------------------------------------------------------------------ */

function renderStats(stats) {
  setText(el.statTotal, formatNumber(stats.total));
  setText(el.welcomeCount, formatNumber(stats.total));
  setText(el.welcomeBatches, `${formatNumber(stats.batchTotal)} batches`);
  setText(el.statBatches, formatNumber(stats.batchTotal));
  setText(el.donutTotal, formatNumber(stats.total));

  for (const item of stats.divisions) {
    const { division, count, percent } = item;
    setText(el.statDivision[division], formatNumber(count));
    setText(el.footDivision[division], `${percent}% of total`);
    const bar = el.barDivision[division];
    if (bar) bar.style.width = `${Math.max(percent, 1.5)}%`;
  }
}

/* ------------------------------------------------------------------ */
/* Charts                                                              */
/* ------------------------------------------------------------------ */

function renderBatches(stats) {
  const batches = [...stats.batches].sort((a, b) => a.batch.localeCompare(b.batch));
  setText(el.batchPill, `${batches.length} ${batches.length === 1 ? 'batch' : 'batches'}`);

  if (batches.length === 0) {
    el.batchChart.innerHTML = '<p class="empty-note" style="grid-column:1/-1">No batch data available yet.</p>';
    el.batchAxis.innerHTML = '';
    return;
  }

  const max = Math.max(...batches.map((batch) => batch.count), 1);
  el.batchChart.setAttribute(
    'aria-label',
    `Batch distribution. ${batches.map((batch) => `Batch ${batch.batch}: ${batch.count} students`).join(', ')}.`,
  );

  el.batchChart.innerHTML = batches.map((batch) => {
    const height = Math.max((batch.count / max) * 100, 2);
    return `
      <div class="bar-col" title="Batch ${escapeHtml(batch.batch)} — ${batch.count} students (${batch.percent}%)">
        <span class="bar-value">${formatNumber(batch.count)}</span>
        <div class="bar-track"><span class="bar-fill" data-division="${escapeHtml(batch.division)}" style="height:${height}%"></span></div>
      </div>`;
  }).join('');

  el.batchAxis.innerHTML = batches.map((batch) => `<span>${escapeHtml(batch.batch)}</span>`).join('');
}

function renderDonut(stats) {
  const active = stats.divisions.filter((item) => item.count > 0);
  const total = stats.total;

  if (total > 0 && active.length > 0) {
    let cursor = 0;
    const stops = active.map((item) => {
      const start = cursor;
      cursor += (item.count / total) * 100;
      return `${DIVISION_COLORS[item.division] || '#D8E0EA'} ${start.toFixed(2)}% ${cursor.toFixed(2)}%`;
    });
    el.donut.style.setProperty('--segments', `conic-gradient(${stops.join(', ')})`);
  } else {
    el.donut.style.setProperty('--segments', 'conic-gradient(#E5EAF1 0 100%)');
  }

  el.legend.innerHTML = stats.divisions.map((item) => `
    <li>
      <span class="legend-dot" data-division="${escapeHtml(item.division)}"></span>
      <span class="legend-name">Division ${escapeHtml(item.division)}</span>
      <span class="legend-value"><strong>${formatNumber(item.count)}</strong> · ${item.percent}%</span>
    </li>`).join('');
}

function renderComparison(stats) {
  const ranked = [...stats.divisions].sort((a, b) => b.count - a.count);
  const max = Math.max(...ranked.map((item) => item.count), 1);

  el.compare.innerHTML = ranked.map((item, index) => `
    <div class="compare-row">
      <div class="compare-head">
        <span class="compare-label">
          <span class="rank-badge">${index + 1}</span>
          <span class="legend-dot" data-division="${escapeHtml(item.division)}"></span>
          Division ${escapeHtml(item.division)}
        </span>
        <span class="compare-value"><strong>${formatNumber(item.count)}</strong> students · ${item.percent}%</span>
      </div>
      <div class="compare-track">
        <span class="compare-fill" data-division="${escapeHtml(item.division)}" style="width:${Math.max((item.count / max) * 100, 2)}%"></span>
      </div>
    </div>`).join('');
}

function renderMatrix(stats) {
  const batches = [...stats.batches].sort((a, b) => a.batch.localeCompare(b.batch));
  setText(el.matrixPill, `${batches.length} batches · ${formatNumber(stats.total)} students`);

  el.matrixBody.innerHTML = batches.map((batch) => `
    <tr>
      <td><span class="matrix-code" data-division="${escapeHtml(batch.division)}">${escapeHtml(batch.batch)}</span></td>
      <td>Division ${escapeHtml(batch.division)}</td>
      <td>${formatNumber(batch.count)}</td>
      <td>${batch.percent}%</td>
    </tr>`).join('') + `
    <tr>
      <td class="matrix-total">Total</td>
      <td class="matrix-total">All divisions</td>
      <td class="matrix-total">${formatNumber(stats.total)}</td>
      <td class="matrix-total">100%</td>
    </tr>`;
}

function renderQuickFilters(stats) {
  const chips = [];
  for (const item of stats.divisions) {
    if (item.count === 0) continue;
    chips.push(`<a class="quick-chip" href="/students.html?division=${escapeHtml(item.division)}">
      <span class="legend-dot" data-division="${escapeHtml(item.division)}"></span>
      Division ${escapeHtml(item.division)} · ${formatNumber(item.count)}
    </a>`);
  }
  for (const batch of [...stats.batches].sort((a, b) => a.batch.localeCompare(b.batch))) {
    chips.push(`<a class="quick-chip" href="/students.html?batch=${escapeHtml(batch.batch)}">
      <span class="legend-dot" data-division="${escapeHtml(batch.division)}"></span>
      Batch ${escapeHtml(batch.batch)} · ${formatNumber(batch.count)}
    </a>`);
  }
  el.quickFilters.innerHTML = chips.join('');
}

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

function studentRow(student, extra = '') {
  return `
    <li class="recent-item">
      <a class="recent-link" href="/students.html?sr=${student.sr_no}">
        <span class="avatar" data-division="${escapeHtml(student.division)}">${escapeHtml(initialsOf(student.name))}</span>
        <span class="recent-main">
          <span class="recent-name">${escapeHtml(student.name)}</span>
          <span class="recent-meta">SR ${formatNumber(student.sr_no)} · ${escapeHtml(student.enrollment_no)}${extra ? ` · ${escapeHtml(extra)}` : ''}</span>
        </span>
        <span class="recent-side">
          <span class="badge ${DIVISION_CLASS[student.division] || 'badge-neutral'}">Division ${escapeHtml(student.division)}</span>
          <span class="badge badge-batch">${escapeHtml(student.batch)}</span>
          <svg class="icon recent-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
        </span>
      </a>
    </li>`;
}

function renderRecent(students) {
  if (students.length === 0) {
    el.recentList.innerHTML = `
      <li>
        <div class="state-block" style="padding:28px 12px">
          <img class="state-art" src="/assets/empty-students.svg" alt="" width="132" height="96" loading="lazy">
          <h3>No students on the register yet</h3>
          <p>Add the first student to see them appear here.</p>
          <a class="btn btn-primary" href="/students.html#add">Add student</a>
        </div>
      </li>`;
    return;
  }
  el.recentList.innerHTML = students.map((student) => studentRow(student)).join('');
}

function renderUpdated(students) {
  if (students.length === 0) {
    el.updatedList.innerHTML = `
      <li>
        <p class="empty-note">No records have been edited yet. Updates appear here as soon as a student record is changed.</p>
      </li>`;
    return;
  }
  el.updatedList.innerHTML = students.map((student) => studentRow(
    student,
    student.updated_at ? `updated ${formatDateTime(student.updated_at)}` : '',
  )).join('');
}

function renderActivity(entries) {
  setText(el.activityPill, `${entries.length} recent`);

  if (entries.length === 0) {
    el.activityList.innerHTML = `
      <div class="activity-item">
        <span class="activity-icon" data-action="update">${''}</span>
        <div class="activity-body">
          <p class="activity-title">No administrative activity recorded yet</p>
          <p class="activity-meta">Adding, editing or deleting a student will be logged here.</p>
        </div>
      </div>`;
    return;
  }

  el.activityList.innerHTML = entries.map((entry) => `
    <div class="activity-item">
      <span class="activity-icon" data-action="${escapeHtml(entry.action)}">${ACIVITY_ICON_SVG(entry.action)}</span>
      <div class="activity-body">
        <p class="activity-title">${escapeHtml(entry.summary)}</p>
        <p class="activity-meta">${escapeHtml(formatDateTime(entry.created_at))} · by @${escapeHtml(entry.actor)}</p>
      </div>
    </div>`).join('');
}

function ACIVITY_ICON_SVG(action) {
  const svg = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 21h16"/>',
    database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/>',
    lock: '<rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  };
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svg[ACTIVITY_ICON[action]] || svg.edit}</svg>`;
}

function bookmarkRow(item, key, srNo) {
  return `
    <span class="link-row">
      <span class="avatar" data-division="${escapeHtml(item.division)}">${escapeHtml(initialsOf(item.name))}</span>
      <a class="link-name" href="/students.html?sr=${item.sr_no}">${escapeHtml(item.name)}</a>
      <span class="link-meta">SR ${item.sr_no}</span>
      <button type="button" data-forget="${key}" data-sr="${srNo}" aria-label="Remove ${escapeHtml(item.name)}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </span>`;
}

function renderBookmarks() {
  const list = favourites();
  el.favourites.innerHTML = list.length
    ? list.map((item) => bookmarkRow(item, 'gpg:favourites', item.sr_no)).join('')
    : '<p class="empty-note">No bookmarked students yet. Use the star on a student profile to bookmark it.</p>';

  const viewed = recentlyViewed();
  el.viewed.innerHTML = viewed.length
    ? viewed.map((item) => bookmarkRow(item, 'gpg:recent-viewed', item.sr_no)).join('')
    : '<p class="empty-note">Profiles you open will appear here for quick access.</p>';
}

function bindBookmarkRemoval() {
  [el.favourites, el.viewed].forEach((container) => {
    container?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-forget]');
      if (!button) return;
      forgetBookmark(button.dataset.forget, Number(button.dataset.sr));
      renderBookmarks();
      toast('Removed from your shortcuts.', 'info');
    });
  });
}

function renderDatabaseStatus(health) {
  const engine = {
    sqlite: 'SQLite (local data file)',
    postgres: 'PostgreSQL',
    postgresql: 'PostgreSQL',
  }[health.database] || health.database;

  el.status.innerHTML = `
    <div><span class="status-dot"></span> Connected to <strong>${escapeHtml(engine)}</strong></div>
    <div>Table <strong>${escapeHtml(health.table)}</strong></div>
    <div><strong>${formatNumber(health.total)}</strong> student records</div>
    <div>Checked ${escapeHtml(formatDateTime(Date.now()))}</div>`;
}

function renderDatabaseError() {
  el.status.innerHTML = `
    <div><span class="status-dot is-off"></span> Database unavailable</div>
    <div>Retry the connection check below</div>`;
}

/* ------------------------------------------------------------------ */
/* Recently added (by creation date, this calendar month)              */
/* ------------------------------------------------------------------ */

function renderRecentAdded(students) {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const created = students.filter((student) => {
    const value = student.created_at ? Date.parse(student.created_at) : Number.NaN;
    return Number.isFinite(value) && value >= monthStart;
  });

  setText(el.statRecent, formatNumber(created.length));
  setText(
    el.footRecent,
    created.length === 0 ? 'no records created this month' : 'records created this month',
  );
}

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */

function showError(show) {
  el.error.hidden = !show;
  if (show) toast('Unable to load dashboard statistics. Please retry.', 'error');
}

let loading = false;

async function loadDashboard() {
  if (loading) return;
  loading = true;

  try {
    const [stats, recent, activity, health] = await Promise.all([
      api.stats(),
      api.students({ sort: 'sr_no', dir: 'desc' }),
      api.activity(12).catch(() => ({ entries: [] })),
      api.health().catch(() => null),
    ]);

    setText(el.welcomeName, session.user?.role || 'Administrator');
    setText(el.welcomeDatabase, health ? ({ sqlite: 'SQLite', postgres: 'PostgreSQL', postgresql: 'PostgreSQL' }[health.database] || health.database) : 'unavailable');
    setText(el.footTotal, `Registered in Semester 3 · ${formatNumber(stats.divisionTotal)} divisions`);

    showError(false);
    renderStats(stats);
    renderRecentAdded(recent.students);
    renderBatches(stats);
    renderDonut(stats);
    renderComparison(stats);
    renderMatrix(stats);
    renderQuickFilters(stats);
    renderRecent(recent.students.slice(0, 5));
    renderUpdated(recent.students.filter((student) => student.updated_at).slice(0, 5));
    renderActivity(activity.entries || []);
    renderBookmarks();

    if (health) renderDatabaseStatus(health);
    else renderDatabaseError();
  } catch (error) {
    console.error('[dashboard]', error);
    showError(true);
    setText(el.statTotal, '—');
    setText(el.welcomeCount, '—');
  } finally {
    loading = false;
  }
}

el.retry?.addEventListener('click', loadDashboard);
el.refreshStatus?.addEventListener('click', () => {
  api.health()
    .then((health) => {
      renderDatabaseStatus(health);
      toast('Database connection verified.', 'success');
    })
    .catch(() => {
      renderDatabaseError();
      toast('Unable to reach the database.', 'error');
    });
});

window.addEventListener('gpg:data-changed', () => loadDashboard());
window.addEventListener('gpg:bookmarks-changed', renderBookmarks);
window.addEventListener('storage', (event) => {
  if (event.key === 'gpg:data-changed') loadDashboard();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) loadDashboard();
});

async function init() {
  await appReady;
  bindBookmarkRemoval();
  renderBookmarks();
  loadDashboard();
}

init();