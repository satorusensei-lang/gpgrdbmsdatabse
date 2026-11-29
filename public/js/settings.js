/**
 * Settings page: institutional information, live database status,
 * account session details and user interface preferences.
 */

import { api } from './api.js';
import { appReady, readPreference, setPreference, session } from './app.js';
import { formatDateTime, toast } from './ui.js';

const PREFS = {
  compact: 'gpg:compact-rows',
  motion: 'gpg:reduce-motion',
  pageSize: 'gpg:page-size',
  idle: 'gpg:idle-minutes',
};

const el = {
  dbStatus: document.getElementById('dbStatus'),
  dbEngine: document.getElementById('dbEngine'),
  dbTable: document.getElementById('dbTable'),
  dbRecords: document.getElementById('dbRecords'),
  dbChecked: document.getElementById('dbChecked'),
  accountUser: document.getElementById('accountUser'),
  accountRole: document.getElementById('accountRole'),
  accountExpiry: document.getElementById('accountExpiry'),
  refresh: document.getElementById('refreshDatabase'),
  signOut: document.getElementById('signOutSettings'),
  compactToggle: document.getElementById('compactToggle'),
  motionToggle: document.getElementById('motionToggle'),
  pageSize: document.getElementById('pageSizeSetting'),
  form: document.getElementById('settingsForm'),
  idle: document.getElementById('idleMinutesSetting'),
  passwordMode: document.getElementById('passwordMode'),
  backupPill: document.getElementById('backupPill'),
  backupSql: document.getElementById('backupSql'),
  backupCsv: document.getElementById('backupCsv'),
  backupExcel: document.getElementById('backupExcel'),
};

const ENGINE_LABELS = {
  sqlite: 'SQLite (local data file)',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
};

function renderAccount() {
  if (!session.authenticated || !session.user) {
    el.accountUser.textContent = 'Administrator';
    el.accountRole.textContent = 'Administrator';
  } else {
    el.accountUser.textContent = `@${session.user.username}`;
    el.accountRole.textContent = session.user.role || 'Administrator';
  }

  if (session.expiresAt) {
    el.accountExpiry.textContent = formatDateTime(session.expiresAt);
  } else {
    el.accountExpiry.textContent = 'Ends when you close the browser';
  }
}

async function loadDatabaseStatus() {
  el.dbStatus.innerHTML = '<span class="badge badge-neutral">Checking…</span>';
  el.dbEngine.textContent = '—';
  el.dbRecords.textContent = '—';
  el.dbChecked.textContent = '—';

  try {
    const health = await api.health();
    const engine = ENGINE_LABELS[health.database] || health.database;

    el.dbStatus.innerHTML = '<span class="badge badge-success">Connected</span>';
    el.dbEngine.textContent = engine;
    el.dbTable.textContent = health.table;
    el.dbRecords.textContent = `${Number(health.total).toLocaleString('en-IN')} students`;
    el.dbChecked.textContent = formatDateTime(Date.now());
  } catch (error) {
    console.error('[settings]', error);
    el.dbStatus.innerHTML = '<span class="badge badge-warn">Unavailable</span>';
    el.dbRecords.textContent = 'Unavailable';
    toast('Unable to reach the database. Please retry.', 'error');
  }
}

function renderSecurity(sessionInfo) {
  const hashed = sessionInfo && sessionInfo.security && sessionInfo.security.passwordHashConfigured;
  if (el.passwordMode) {
    el.passwordMode.textContent = hashed
      ? 'scrypt password hash (APP_PASSWORD_HASH)'
      : 'Environment credential (APP_PASSWORD)';
  }
}

function syncPreferences() {
  const idleValue = readPreference(PREFS.idle, ['15', '30', '60', '120', '0']) === 'off' ? '30' : readPreference(PREFS.idle, ['15', '30', '60', '120', '0']);
  el.idle.value = idleValue;
  el.compactToggle.checked = readPreference(PREFS.compact) === 'on';
  el.motionToggle.checked = readPreference(PREFS.motion) === 'on';
  el.pageSize.value = readPreference(PREFS.pageSize, ['10', '25', '50']) === 'off' ? '10' : readPreference(PREFS.pageSize, ['10', '25', '50']);
}

function bindEvents() {
  el.refresh.addEventListener('click', loadDatabaseStatus);

  el.signOut.addEventListener('click', async () => {
    try { await api.logout(); } catch (error) { console.error('[logout]', error); }
    window.location.replace('/login.html');
  });

  el.compactToggle.addEventListener('change', () => {
    setPreference(PREFS.compact, el.compactToggle.checked ? 'on' : 'off');
    toast(el.compactToggle.checked ? 'Compact rows enabled.' : 'Standard rows restored.');
  });

  el.motionToggle.addEventListener('change', () => {
    setPreference(PREFS.motion, el.motionToggle.checked ? 'on' : 'off');
    toast(el.motionToggle.checked ? 'Animations reduced.' : 'Animations restored.');
  });

  el.pageSize.addEventListener('change', () => {
    setPreference(PREFS.pageSize, el.pageSize.value);
    toast(`Default rows per page set to ${el.pageSize.value}.`);
  });

  el.form.addEventListener('submit', (event) => event.preventDefault());

  el.idle?.addEventListener('change', () => {
    setPreference(PREFS.idle, el.idle.value);
    window.dispatchEvent(new Event('gpg:idle-changed'));
    toast(el.idle.value === '0' ? 'Automatic sign-out disabled.' : `Automatic sign-out after ${el.idle.value} minutes of inactivity.`);
  });

  const download = (path, filename) => {
    const link = document.createElement('a');
    link.href = `${path}${path.includes('?') ? '&' : '?'}_=${Date.now()}`;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  el.backupSql?.addEventListener('click', () => {
    download('/api/backup', `gpg-student-backup-${new Date().toISOString().slice(0, 10)}.sql`);
    toast('SQL backup downloaded.', 'success');
  });
  el.backupCsv?.addEventListener('click', () => {
    download('/api/reports/csv?scope=all', 'gpg-student-directory.csv');
    toast('CSV export downloaded.', 'success');
  });
  el.backupExcel?.addEventListener('click', () => {
    download('/api/reports/excel?scope=all', 'gpg-student-directory.xls');
    toast('Excel export downloaded.', 'success');
  });
}

async function init() {
  await appReady;
  bindEvents();
  syncPreferences();
  renderAccount();
  renderSecurity(session);
  loadDatabaseStatus();

  try {
    const summary = await api.reportsSummary?.();
    if (summary && el.backupPill) {
      el.backupPill.textContent = `${summary.total} records in the backup`;
    }
  } catch { /* optional endpoint */ }
}

init();