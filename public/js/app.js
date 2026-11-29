/**
 * Shared application shell: sidebar, top bar, mobile drawer, user menu,
 * global search palette, idle auto-logout and user preferences.
 */

import { api } from './api.js';
import { icon } from './icons.js';
import { debounce, escapeHtml, toast } from './ui.js';

const NAV = [
  {
    section: 'Overview',
    items: [{ id: 'dashboard', label: 'Dashboard', href: '/', icon: 'dashboard' }],
  },
  {
    section: 'Management',
    items: [
      { id: 'students', label: 'Students', href: '/students.html', icon: 'students' },
      { id: 'add', label: 'Add Student', href: '/students.html#add', icon: 'userPlus' },
      { id: 'reports', label: 'Reports', href: '/reports.html', icon: 'download' },
      { id: 'import', label: 'Import Students', href: '/import.html', icon: 'download' },
    ],
  },
  {
    section: 'System',
    items: [{ id: 'settings', label: 'Settings', href: '/settings.html', icon: 'settings' }],
  },
];

const PREFS = {
  collapsed: 'gpg:sidebar-collapsed',
  compact: 'gpg:compact-rows',
  motion: 'gpg:reduce-motion',
  pageSize: 'gpg:page-size',
  idle: 'gpg:idle-minutes',
  recent: 'gpg:recent-viewed',
  favourites: 'gpg:favourites',
};

const store = {
  get(key) {
    try { return window.localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { window.localStorage.setItem(key, value); } catch { /* storage unavailable */ }
  },
};

export function readPreference(key, allowed = ['on', 'off']) {
  const value = store.get(key);
  return allowed.includes(value) ? value : 'off';
}

export function setPreference(key, value) {
  store.set(key, value);
  applyPreferences();
}

export function applyPreferences() {
  const compact = readPreference(PREFS.compact) === 'on';
  const still = readPreference(PREFS.motion) === 'on';
  document.body.classList.toggle('compact-rows', compact);
  document.body.classList.toggle('reduce-motion', still);
}

/** Notifies open tabs (dashboard) that student data changed. */
export function notifyDataChanged() {
  try {
    window.dispatchEvent(new CustomEvent('gpg:data-changed'));
    window.localStorage.setItem('gpg:data-changed', String(Date.now()));
  } catch { /* storage unavailable */ }
}

/* ------------------------------------------------------------------ */
/* Bookmarks: favourites and recently viewed (per browser)             */
/* ------------------------------------------------------------------ */

function readList(key) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function writeList(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new CustomEvent('gpg:bookmarks-changed'));
  } catch { /* storage unavailable */ }
}

export function rememberViewed(student) {
  if (!student || !student.sr_no) return;
  const list = readList(PREFS.recent).filter((item) => item.sr_no !== student.sr_no);
  list.unshift({
    sr_no: student.sr_no,
    name: student.name,
    enrollment_no: student.enrollment_no,
    division: student.division,
    batch: student.batch,
  });
  writeList(PREFS.recent, list.slice(0, 12));
}

export function recentlyViewed(limit = 8) {
  return readList(PREFS.recent).slice(0, limit);
}

export function isFavourite(srNo) {
  return readList(PREFS.favourites).some((item) => item.sr_no === srNo);
}

export function toggleFavourite(student) {
  const list = readList(PREFS.favourites);
  const existing = list.findIndex((item) => item.sr_no === student.sr_no);
  if (existing >= 0) {
    list.splice(existing, 1);
    writeList(PREFS.favourites, list);
    return false;
  }
  list.unshift({
    sr_no: student.sr_no,
    name: student.name,
    enrollment_no: student.enrollment_no,
    division: student.division,
    batch: student.batch,
  });
  writeList(PREFS.favourites, list.slice(0, 40));
  return true;
}

export function favourites(limit = 12) {
  return readList(PREFS.favourites).slice(0, limit);
}

export function forgetBookmark(key, srNo) {
  const list = readList(key).filter((item) => item.sr_no !== srNo);
  writeList(key, list);
}

export function initialsOf(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function buildSidebar(user) {
  const page = document.body.dataset.page || '';
  const sections = NAV.map((group) => `
    <div class="nav-section">
      <p class="nav-title">${group.section}</p>
      <div class="nav-items">
        ${group.items.map((item) => `
          <a class="nav-link${page === item.id ? ' is-active' : ''}" href="${item.href}" title="${item.label}"${page === item.id ? ' aria-current="page"' : ''}>
            <span class="nav-icon">${icon(item.icon)}</span>
            <span class="nav-label">${item.label}</span>
          </a>`).join('')}
      </div>
    </div>`).join('');

  return `
    <div class="sidebar-inner">
      <a class="sidebar-brand" href="/" aria-label="GPG Student Database home">
        <span class="brand-mark">${icon('layers', 'brand-mark-icon')}</span>
        <span class="brand-text">
          <strong>GPG</strong>
          <span>Student Database</span>
        </span>
      </a>

      <nav class="sidebar-nav" aria-label="Primary navigation">
        ${sections}
      </nav>

      <div class="sidebar-foot">
        <div class="nav-link sidebar-user" title="${user?.username || 'Administrator'}">
          <span class="avatar avatar-side">${(user?.username || 'ad').slice(0, 2).toUpperCase()}</span>
          <span class="nav-label sidebar-user-text">
            <strong>${user?.role || 'Administrator'}</strong>
            <span>@${user?.username || 'admin'}</span>
          </span>
        </div>
        <button class="nav-link nav-logout" type="button" id="sidebarLogout" title="Sign out">
          <span class="nav-icon">${icon('logout')}</span>
          <span class="nav-label">Sign out</span>
        </button>
      </div>
    </div>`;
}

function buildTopbar(user) {
  const page = document.body.dataset.title || 'Dashboard';
  const hint = document.body.dataset.subtitle || '';

  return `
    <div class="topbar-left">
      <button class="icon-btn menu-btn" type="button" id="navToggle" aria-label="Open navigation menu" aria-expanded="false">
        ${icon('menu')}
      </button>
      <button class="icon-btn collapse-btn" type="button" id="sidebarCollapse" aria-label="Collapse sidebar">
        ${icon('chevronLeft')}
      </button>
      <button class="search-launcher" type="button" id="searchLauncher">
        ${icon('search')}
        <span>Search students…</span>
        <kbd>/</kbd>
      </button>
      <nav class="breadcrumb" aria-label="Breadcrumb">
        <a href="/">GPG Student Database</a>
        <span class="breadcrumb-sep">${icon('chevronRight', 'icon-xs')}</span>
        <span class="breadcrumb-current">${page}</span>
      </nav>
    </div>

    <div class="topbar-right">
      <span class="top-pill" title="Academic year and examination session">
        ${icon('calendar', 'icon-sm')} AY 2026–27 · Winter 2026
      </span>
      <span class="top-date">${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
      <div class="user-menu" id="userMenu">
        <button class="user-btn" type="button" id="userBtn" aria-haspopup="true" aria-expanded="false">
          <span class="avatar avatar-sm">${(user?.username || 'ad').slice(0, 2).toUpperCase()}</span>
          <span class="user-text">
            <strong>${user?.role || 'Administrator'}</strong>
            <span>${user?.username || 'admin'}</span>
          </span>
          ${icon('chevronDown', 'icon-sm')}
        </button>
        <div class="menu-dropdown" id="userDropdown" hidden>
          <p class="dropdown-head">Signed in as <strong>@${user?.username || 'admin'}</strong></p>
          <a class="dropdown-item" href="/settings.html">${icon('settings')} Profile & settings</a>
          <a class="dropdown-item" href="/reports.html">${icon('download')} Reports & exports</a>
          <button class="dropdown-item" type="button" id="logoutBtn">${icon('logout')} Sign out</button>
        </div>
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Global search palette                                                */
/* ------------------------------------------------------------------ */

let paletteState = { open: false, results: [], active: 0 };

function renderPalette() {
  const results = document.getElementById('paletteResults');
  const hint = document.getElementById('paletteHint');
  if (!results) return;

  if (paletteState.results.length === 0) {
    results.innerHTML = '<p class="palette-empty">Type a name, enrollment number or SR number.</p>';
    return;
  }

  results.innerHTML = paletteState.results.map((student, index) => `
    <button class="palette-result${index === paletteState.active ? ' is-active' : ''}" type="button" data-sr="${student.sr_no}">
      <span class="avatar" data-division="${escapeHtml(student.division)}">${escapeHtml(initialsOf(student.name))}</span>
      <span class="palette-result-main">
        <span class="palette-result-name">${escapeHtml(student.name)}</span>
        <span class="palette-result-meta">SR ${student.sr_no} · ${escapeHtml(student.enrollment_no)}</span>
      </span>
      <span class="badge ${student.division === 'A' ? 'badge-a' : student.division === 'B' ? 'badge-b' : 'badge-c'}">${escapeHtml(student.division)}</span>
    </button>`).join('');

  if (hint) {
    hint.textContent = `${paletteState.results.length} match${paletteState.results.length === 1 ? '' : 'es'} · Enter to open the first result`;
  }
}

async function searchStudents(query) {
  const text = query.trim();
  if (text.length < 2) {
    paletteState = { ...paletteState, results: [], active: 0 };
    renderPalette();
    return;
  }

  try {
    const data = await api.students({ q: text, sort: 'sr_no', dir: 'asc' });
    paletteState = {
      ...paletteState,
      results: data.students.slice(0, 8),
      active: 0,
    };
    renderPalette();
  } catch (error) {
    console.error('[search]', error);
  }
}

function openPalette() {
  if (paletteState.open) return;
  paletteState.open = true;

  const backdrop = document.createElement('div');
  backdrop.className = 'palette-backdrop';
  backdrop.id = 'paletteBackdrop';
  backdrop.innerHTML = `
    <div class="palette" role="dialog" aria-modal="true" aria-label="Search students">
      <div class="palette-head">
        <input id="paletteInput" type="search" placeholder="Search by name, enrollment number or SR number" autocomplete="off" spellcheck="false">
      </div>
      <p class="palette-hint" id="paletteHint">Type a name, enrollment number or SR number.</p>
      <div class="palette-results" id="paletteResults"></div>
    </div>`;
  document.body.appendChild(backdrop);

  const input = backdrop.querySelector('#paletteInput');
  const debounced = debounce((value) => searchStudents(value), 180);

  input.addEventListener('input', () => debounced(input.value));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const total = paletteState.results.length;
      if (total === 0) return;
      paletteState.active = event.key === 'ArrowDown'
        ? (paletteState.active + 1) % total
        : (paletteState.active - 1 + total) % total;
      renderPalette();
    }
    if (event.key === 'Enter') {
      const chosen = paletteState.results[paletteState.active];
      if (chosen) {
        window.location.href = `/students.html?sr=${chosen.sr_no}`;
      }
    }
  });

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closePalette();
    const result = event.target.closest('[data-sr]');
    if (result) window.location.href = `/students.html?sr=${result.dataset.sr}`;
  });

  document.addEventListener('keydown', paletteEscape);
  setTimeout(() => input.focus(), 30);
}

function paletteEscape(event) {
  if (event.key === 'Escape') closePalette();
}

function closePalette() {
  paletteState.open = false;
  document.getElementById('paletteBackdrop')?.remove();
  document.removeEventListener('keydown', paletteEscape);
}

/* ------------------------------------------------------------------ */
/* Idle session timeout (configurable)                                  */
/* ------------------------------------------------------------------ */

const IDLE_DEFAULT_MINUTES = 30;

function idleMinutes() {
  const value = Number.parseInt(localStorage.getItem(PREFS.idle) || '', 10);
  if (!Number.isInteger(value) || value < 0) return IDLE_DEFAULT_MINUTES;
  return Math.min(value, 480);
}

function startIdleTimer() {
  let timer = null;
  let warned = false;

  const reset = () => {
    warned = false;
    clearTimeout(timer);
    const minutes = idleMinutes();
    if (minutes === 0) return;
    timer = setTimeout(async () => {
      if (warned) return;
      warned = true;
      toast('Session expired after inactivity. Please sign in again.', 'info');
      try { await api.logout(); } catch (error) { console.error('[idle]', error); }
      setTimeout(() => window.location.replace('/login.html'), 1600);
    }, minutes * 60 * 1000);
  };

  ['click', 'keydown', 'touchstart', 'visibilitychange'].forEach((eventName) => {
    window.addEventListener(eventName, reset, { passive: true });
  });

  window.addEventListener('gpg:idle-changed', reset);
  reset();
}

function buildFooter() {
  const year = new Date().getFullYear();
  return `
    <div class="footer-inner">
      <div class="footer-brand">
        <span class="brand-mark brand-mark-sm">${icon('layers', 'brand-mark-icon')}</span>
        <div>
          <strong>GPG Student Database</strong>
          <span>Government Polytechnic Gandhinagar · Computer Engineering</span>
        </div>
      </div>
      <p class="footer-note">Academic Year 2026–27 · Semester 3 · ${year}</p>
    </div>`;
}

function bindShell() {
  const sidebar = document.getElementById('sidebar');
  const scrim = document.getElementById('scrim');
  const body = document.body;

  const closeDrawer = () => {
    body.classList.remove('nav-open');
    document.getElementById('scrim')?.setAttribute('hidden', '');
    document.getElementById('navToggle')?.setAttribute('aria-expanded', 'false');
  };

  const openDrawer = () => {
    body.classList.add('nav-open');
    scrim?.removeAttribute('hidden');
    document.getElementById('navToggle')?.setAttribute('aria-expanded', 'true');
  };

  document.getElementById('navToggle')?.addEventListener('click', () => {
    body.classList.contains('nav-open') ? closeDrawer() : openDrawer();
  });
  document.getElementById('scrim')?.addEventListener('click', closeDrawer);

  document.getElementById('searchLauncher')?.addEventListener('click', openPalette);
  document.addEventListener('keydown', (event) => {
    const tag = (event.target?.tagName || '').toLowerCase();
    if (event.key === '/' && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
      event.preventDefault();
      openPalette();
    }
  });
  sidebar?.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeDrawer));

  const collapseButton = document.getElementById('sidebarCollapse');
  collapseButton?.addEventListener('click', () => {
    const collapsed = body.classList.toggle('sidebar-collapsed');
    setPreference(PREFS.collapsed, collapsed ? 'on' : 'off');
    collapseButton.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    collapseButton.innerHTML = icon(collapsed ? 'chevronRight' : 'chevronLeft');
  });

  const syncCollapseButton = () => {
    const collapsed = body.classList.contains('sidebar-collapsed');
    const button = document.getElementById('sidebarCollapse');
    if (button) {
      button.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
      button.innerHTML = icon(collapsed ? 'chevronRight' : 'chevronLeft');
    }
  };
  syncCollapseButton();

  const logout = async () => {
    try {
      await api.logout();
    } catch (error) {
      console.error('[logout]', error);
    }
    window.location.replace('/login.html');
  };

  document.getElementById('logoutBtn')?.addEventListener('click', logout);
  document.getElementById('sidebarLogout')?.addEventListener('click', logout);

  const userBtn = document.getElementById('userBtn');
  const userMenu = document.getElementById('userMenu');
  const dropdown = document.getElementById('userDropdown');

  const setMenu = (open) => {
    if (!dropdown) return;
    dropdown.hidden = !open;
    userBtn?.setAttribute('aria-expanded', String(open));
    userMenu?.classList.toggle('is-open', open);
  };

  userBtn?.addEventListener('click', (event) => {
    event.stopPropagation();
    setMenu(dropdown.hidden);
  });
  dropdown?.addEventListener('click', (event) => {
    if (event.target.closest('a')) setMenu(false);
  });
  document.addEventListener('click', (event) => {
    if (!userMenu?.contains(event.target)) setMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setMenu(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && body.classList.contains('nav-open')) closeDrawer();
  });
}

export let session = { authenticated: false, user: null };

export const appReady = (async () => {
  applyPreferences();

  try {
    session = await api.session();
  } catch {
    session = { authenticated: false, user: null };
  }

  if (!session.authenticated) {
    const next = `${window.location.pathname}${window.location.search}`;
    window.location.replace(`/login.html?next=${encodeURIComponent(next === '/login.html' ? '/' : next)}`);
    return session;
  }

  if (readPreference(PREFS.collapsed) === 'on') {
    document.body.classList.add('sidebar-collapsed');
  }

  const sidebar = document.getElementById('sidebar');
  if (sidebar) sidebar.innerHTML = buildSidebar(session.user);

  const topbar = document.getElementById('topbar');
  if (topbar) topbar.innerHTML = buildTopbar(session.user);

  const footer = document.getElementById('appFooter');
  if (footer) footer.innerHTML = buildFooter();

  bindShell();
  startIdleTimer();
  requestAnimationFrame(() => document.body.classList.add('is-ready'));

  return session;
})();

appReady.catch((error) => console.error('[shell]', error));

window.addEventListener('gpg:logout-request', () => {
  document.getElementById('logoutBtn')?.click();
});