/**
 * Student directory: search, filters, sorting, pagination, student profile,
 * add / edit / delete with validation and duplicate enrollment protection.
 */

import { api } from './api.js';
import {
  appReady,
  notifyDataChanged,
  isFavourite,
  toggleFavourite,
  rememberViewed,
} from './app.js';
import { icon } from './icons.js';
import {
  escapeHtml,
  formatNumber,
  debounce,
  toast,
  setupDialogs,
  openDialog,
  closeDialog,
  setButtonLoading,
  formatDateTime,
} from './ui.js';

const SORT_KEYS = ['sr_no', 'enrollment_no', 'name', 'division', 'batch'];
const ENROLLMENT_PATTERN = /^\d{12}$/;
const NAME_PATTERN = /^[A-Z][A-Z .'-]*$/;
const BATCH_PATTERN = /^[A-C][1-9]$/;
const PAGE_SIZES = [10, 25, 50];
const PREFS_KEY = 'gpg:page-size';

const el = {
  search: document.getElementById('searchInput'),
  clearSearch: document.getElementById('clearSearch'),
  division: document.getElementById('divisionFilter'),
  batch: document.getElementById('batchFilter'),
  sort: document.getElementById('sortSelect'),
  dirToggle: document.getElementById('dirToggle'),
  dirLabel: document.getElementById('dirLabel'),
  reset: document.getElementById('resetFilters'),
  resetTop: document.getElementById('clearFiltersTop'),
  activeFilters: document.getElementById('activeFilters'),
  table: document.getElementById('studentTable'),
  rows: document.getElementById('studentRows'),
  cards: document.getElementById('studentCards'),
  loading: document.getElementById('tableLoading'),
  summary: document.getElementById('resultSummary'),
  pageInfo: document.getElementById('pageInfo'),
  footerInfo: document.getElementById('footerInfo'),
  empty: document.getElementById('emptyState'),
  emptyArt: document.getElementById('emptyArt'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyText: document.getElementById('emptyText'),
  emptyReset: document.getElementById('emptyReset'),
  tablePanel: document.getElementById('tablePanel'),
  pagination: document.getElementById('pagination'),
  pageSizeSelect: document.getElementById('pageSizeSelect'),
  detailsDialog: document.getElementById('detailsDialog'),
  detailsBody: document.getElementById('detailsBody'),
  editFromDetails: document.getElementById('editFromDetails'),
  deleteFromDetails: document.getElementById('deleteFromDetails'),
  formDialog: document.getElementById('formDialog'),
  form: document.getElementById('studentForm'),
  formTitle: document.getElementById('formHeading'),
  formIntro: document.getElementById('formIntro'),
  formSubmit: document.getElementById('formSubmit'),
  formSubmitLabel: document.getElementById('formSubmitLabel'),
  formError: document.getElementById('formError'),
  formErrorText: document.getElementById('formErrorText'),
  enrollment: document.getElementById('enrollmentInput'),
  name: document.getElementById('nameInput'),
  divisionInput: document.getElementById('divisionInput'),
  batchInput: document.getElementById('batchInput'),
  deleteDialog: document.getElementById('deleteDialog'),
  deleteText: document.getElementById('deleteText'),
  confirmDelete: document.getElementById('confirmDelete'),
  bulkBar: document.getElementById('bulkBar'),
  bulkCount: document.getElementById('bulkCount'),
  bulkSelectAll: document.getElementById('bulkSelectAll'),
  bulkClear: document.getElementById('bulkClear'),
  bulkExportCsv: document.getElementById('bulkExportCsv'),
  bulkExportExcel: document.getElementById('bulkExportExcel'),
  bulkPrint: document.getElementById('bulkPrint'),
  selectAllTop: document.getElementById('selectAllTop'),
  quickFilters: document.getElementById('quickFilters'),
  options: document.getElementById('options'),
};

const state = {
  q: '',
  division: '',
  batch: '',
  sort: 'sr_no',
  dir: 'asc',
  page: 1,
  pageSize: Number.parseInt(localStorage.getItem(PREFS_KEY), 10) || 10,
  selected: new Set(),
  options: { divisions: [], batches: [] },
};

let options = { divisions: ['A', 'B', 'C'], batches: [] };

/** Bulk selection is intentionally read-only: it exports/prints, never edits. */
function syncBulkBar() {
  const count = state.selected.size;
  if (el.bulkCount) el.bulkCount.textContent = `${count} selected`;
  el.bulkBar?.classList.toggle('is-visible', count > 0);

  if (el.selectAllTop) {
    const visible = visibleStudents();
    el.selectAllTop.checked = visible.length > 0 && visible.every((student) => state.selected.has(student.sr_no));
    el.selectAllTop.indeterminate = visible.some((student) => state.selected.has(student.sr_no))
      && !visible.every((student) => state.selected.has(student.sr_no));
  }
}

function visibleStudents() {
  return students.slice(pageStart(), pageStart() + state.pageSize);
}

function toggleSelected(srNo, checked) {
  if (checked) state.selected.add(srNo);
  else state.selected.delete(srNo);
  syncBulkBar();
}

function clearSelection() {
  state.selected.clear();
  renderStudents();
}

function triggerBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Exports exactly the rows that are selected on screen. */
function bulkExport(kind) {
  const chosen = students.filter((student) => state.selected.has(student.sr_no));
  if (chosen.length === 0) {
    toast('Select at least one student first.', 'error');
    return;
  }

  if (kind === 'print') {
    const ids = [...state.selected].join(',');
    window.location.href = `/print.html?sr=${encodeURIComponent(ids)}`;
    return;
  }

  const header = ['SR NO', 'Enrollment No', 'Student Name', 'Division', 'Batch'];
  const rows = chosen.map((student) => [student.sr_no, student.enrollment_no, student.name, student.division, student.batch]);

  if (kind === 'csv') {
    const csv = [header.join(',')]
      .concat(rows.map((row) => row.map((cell) => (String(cell).includes(',') ? `"${cell}"` : cell)).join(',')))
      .join('\n');
    triggerBlob(new Blob([`\uFEFF${csv}\n`], { type: 'text/csv;charset=utf-8' }), `gpg-selected-${chosen.length}-students.csv`);
    toast(`Exported ${chosen.length} selected student(s) to CSV.`, 'success');
    return;
  }

  const escape = (value) => String(value)
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>');
  const sheet = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">',
    '<Worksheet ss:Name="Selected students"><Table>',
    `<Row>${header.map((cell) => `<Cell><Data ss:Type="String">${cell}</Data></Cell>`).join('')}</Row>`,
    ...rows.map((row) => `<Row>${row.map((cell) => `<Cell><Data ss:Type="String">${escape(cell)}</Data></Cell>`).join('')}</Row>`),
    '</Table></Worksheet></Workbook>',
  ].join('\n');
  triggerBlob(new Blob([`\uFEFF${sheet}`], { type: 'application/vnd.ms-excel' }), `gpg-selected-${chosen.length}-students.xls`);
  toast(`Exported ${chosen.length} selected student(s) to Excel.`, 'success');
}
let students = [];
let matched = 0;
let registerTotal = 0;
let editing = null;
let active = null;
let pendingDelete = null;
let requestSeq = 0;

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

function batchesFor(division) {
  const list = options.batches.filter((batch) => (division ? batch.division === division : true));
  const unique = [...new Set(list.map((batch) => batch.batch))];
  return unique.sort();
}

function renderBatchFilter() {
  const list = batchesFor(state.division);
  el.batch.innerHTML = '<option value="">All batches</option>'
    + list.map((batch) => {
      const info = options.batches.find((item) => item.batch === batch);
      return `<option value="${escapeHtml(batch)}">${escapeHtml(batch)}${info ? ` · ${formatNumber(info.count)}` : ''}</option>`;
    }).join('');

  if (state.batch && !list.includes(state.batch)) {
    state.batch = '';
  }
  el.batch.value = state.batch;
}

function renderBatchFormOptions(division, selected) {
  const list = batchesFor(division);
  const values = selected && !list.includes(selected) ? [...list, selected] : list;

  el.batchInput.innerHTML = '<option value="">Select batch</option>'
    + values.map((batch) => `<option value="${escapeHtml(batch)}">${escapeHtml(batch)}</option>`).join('');
  el.batchInput.value = selected || '';
}

async function loadOptions() {
  const data = await api.options();
  options = { divisions: data.divisions, batches: data.batches };
  if (!options.divisions.includes(state.division)) state.division = '';
  renderBatchFilter();
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function initialsOf(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function divisionBadge(division) {
  const cls = division === 'A' ? 'badge-a' : division === 'B' ? 'badge-b' : 'badge-c';
  return `<span class="badge ${cls}">${escapeHtml(division)}</span>`;
}

function renderSummary() {
  const filtered = Boolean(state.q || state.division || state.batch);
  if (filtered) {
    el.summary.textContent = `${formatNumber(matched)} matching students`;
    el.pageInfo.textContent = `Showing ${formatNumber(pageStart() + 1)}–${formatNumber(pageEnd())} of ${formatNumber(matched)} matching students`;
  } else {
    el.summary.textContent = `${formatNumber(registerTotal)} students in the register`;
    el.pageInfo.textContent = `Showing ${formatNumber(pageStart() + 1)}–${formatNumber(pageEnd())} of ${formatNumber(matched)} students`;
  }
  el.footerInfo.textContent = `Page ${formatNumber(state.page)} of ${formatNumber(totalPages())} · ${formatNumber(matched)} records`;
}

function pageStart() { return (state.page - 1) * state.pageSize; }
function pageEnd() { return Math.min(pageStart() + state.pageSize, matched); }
function totalPages() { return Math.max(1, Math.ceil(matched / state.pageSize)); }

function renderPageControls() {
  const pages = totalPages();
  const current = state.page;
  const items = [];

  items.push(`<button class="page-btn" type="button" data-page="prev" ${current === 1 ? 'disabled' : ''} aria-label="Previous page">${icon('chevronLeft', 'icon-xs')}</button>`);

  const push = (value) => {
    const isActive = value === current;
    items.push(`<button class="page-btn${isActive ? ' is-active' : ''}" type="button" data-page="${value}"${isActive ? ' aria-current="page"' : ''}>${value}</button>`);
  };

  const window = [];
  const start = Math.max(1, Math.min(current - 1, pages - 2));
  for (let value = start; value <= Math.min(start + 2, pages); value += 1) window.push(value);

  if (window[0] > 1) {
    push(1);
    if (window[0] > 2) items.push('<span class="page-ellipsis">…</span>');
  }
  window.forEach(push);
  if (window[window.length - 1] < pages) {
    if (window[window.length - 1] < pages - 1) items.push('<span class="page-ellipsis">…</span>');
    push(pages);
  }

  items.push(`<button class="page-btn" type="button" data-page="next" ${current === pages ? 'disabled' : ''} aria-label="Next page">${icon('chevronRight', 'icon-xs')}</button>`);

  el.pagination.innerHTML = items.join('');
}

function renderRows() {
  const slice = students.slice(pageStart(), pageStart() + state.pageSize);

  el.rows.innerHTML = slice.map((student) => `
    <tr data-sr="${student.sr_no}" tabindex="0">
      <td class="select-cell">
        <input type="checkbox" data-select="${student.sr_no}" ${state.selected.has(student.sr_no) ? 'checked' : ''} aria-label="Select ${escapeHtml(student.name)}">
      </td>
      <td class="cell-sr">${student.sr_no}</td>
      <td class="cell-enroll">${escapeHtml(student.enrollment_no)}</td>
      <td class="cell-name">${escapeHtml(student.name)}</td>
      <td class="cell-division">${divisionBadge(student.division)}</td>
      <td class="cell-batch"><span class="badge badge-batch">${escapeHtml(student.batch)}</span></td>
      <td class="cell-actions">
        <div class="row-actions">
          <button class="icon-btn" type="button" data-action="view" data-sr="${student.sr_no}" aria-label="View ${escapeHtml(student.name)}" title="View profile">${icon('eye')}</button>
          <button class="icon-btn" type="button" data-action="edit" data-sr="${student.sr_no}" aria-label="Edit ${escapeHtml(student.name)}" title="Edit student">${icon('edit')}</button>
          <button class="icon-btn danger" type="button" data-action="delete" data-sr="${student.sr_no}" aria-label="Delete ${escapeHtml(student.name)}" title="Delete student">${icon('trash')}</button>
        </div>
      </td>
    </tr>`).join('');

  el.cards.innerHTML = slice.map((student) => `
    <li>
      <div class="student-card" data-sr="${student.sr_no}">
        <div class="card-top">
          <input class="card-select" type="checkbox" data-select="${student.sr_no}" ${state.selected.has(student.sr_no) ? 'checked' : ''} aria-label="Select ${escapeHtml(student.name)}">
          <span class="avatar" data-division="${escapeHtml(student.division)}">${escapeHtml(initialsOf(student.name))}</span>
          <span class="card-main">
            <span class="card-name">${escapeHtml(student.name)}</span>
            <span class="card-meta">SR ${student.sr_no} · ${escapeHtml(student.enrollment_no)}</span>
          </span>
        </div>
        <div class="card-badges">
          ${divisionBadge(student.division)}
          <span class="badge badge-batch">Batch ${escapeHtml(student.batch)}</span>
        </div>
        <div class="card-actions">
          <button class="btn btn-soft" type="button" data-action="view" data-sr="${student.sr_no}">${icon('eye')} View</button>
          <button class="btn btn-soft" type="button" data-action="edit" data-sr="${student.sr_no}">${icon('edit')} Edit</button>
          <button class="btn btn-danger-soft" type="button" data-action="delete" data-sr="${student.sr_no}">${icon('trash')} Delete</button>
        </div>
      </div>
    </li>`).join('');
}

function renderFilters() {
  const chips = [];
  if (state.q) {
    chips.push(`<span class="filter-chip">“${escapeHtml(state.q)}”<button type="button" data-clear="q" aria-label="Clear search filter">${icon('close', 'icon-xs')}</button></span>`);
  }
  if (state.division) {
    chips.push(`<span class="filter-chip">Division ${escapeHtml(state.division)}<button type="button" data-clear="division" aria-label="Clear division filter">${icon('close', 'icon-xs')}</button></span>`);
  }
  if (state.batch) {
    chips.push(`<span class="filter-chip">Batch ${escapeHtml(state.batch)}<button type="button" data-clear="batch" aria-label="Clear batch filter">${icon('close', 'icon-xs')}</button></span>`);
  }
  el.activeFilters.innerHTML = chips.join('');
}

function renderEmpty() {
  const noResults = students.length === 0;
  el.empty.hidden = !noResults;

  if (noResults) {
    const filtered = Boolean(state.q || state.division || state.batch);
    el.emptyArt.src = filtered ? '/assets/empty-search.svg' : '/assets/empty-students.svg';
    el.emptyTitle.textContent = filtered ? 'No students found' : 'The register is empty';
    el.emptyText.textContent = filtered
      ? 'No student matches the current search or filters. Try another name, enrollment number or clear the filters.'
      : 'No students have been added yet. Start by adding the first student to the register.';
    el.emptyReset.textContent = filtered ? 'Clear filters' : 'Add student';
  }
}

function updateDirLabel() {
  const ascending = state.dir === 'asc';
  el.dirLabel.textContent = ascending ? 'Ascending' : 'Descending';
  el.dirToggle.setAttribute('aria-label', `Sort ${ascending ? 'ascending' : 'descending'}. Tap to reverse.`);
  el.dirToggle.setAttribute('title', `Sort ${ascending ? 'descending' : 'ascending'}`);
}

function renderSortState() {
  el.table.querySelectorAll('th[data-col]').forEach((th) => {
    if (th.dataset.col === state.sort) {
      th.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
    } else {
      th.removeAttribute('aria-sort');
    }
  });
  el.sort.value = state.sort;
  updateDirLabel();
}

function setBusy(busy) {
  el.tablePanel.setAttribute('aria-busy', String(busy));
  el.loading.hidden = !busy;
}

function renderStudents() {
  renderSummary();
  renderRows();
  renderPageControls();
  renderFilters();
  renderQuickFilters();
  renderSortState();
  renderEmpty();
  el.clearSearch.hidden = !state.q;
}

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */

function resetToFirstPage() {
  state.page = 1;
}

async function loadStudents() {
  const seq = ++requestSeq;
  setBusy(true);

  try {
    const data = await api.students({
      q: state.q,
      division: state.division,
      batch: state.batch,
      sort: state.sort,
      dir: state.dir,
    });

    if (seq !== requestSeq) return;

    students = data.students;
    matched = Number(data.count || students.length);
    registerTotal = Number(data.total || students.length);

    if (state.page > totalPages()) state.page = totalPages();
    renderStudents();
    syncUrl();
  } catch (error) {
    if (seq !== requestSeq) return;
    console.error('[students]', error);
    toast(error.message || 'Could not load students.', 'error');
    el.rows.innerHTML = '';
    el.cards.innerHTML = '';
    el.summary.textContent = 'Unable to load students';
    el.pageInfo.textContent = 'Please try again in a moment';
    el.empty.hidden = false;
    el.emptyArt.src = '/assets/empty-search.svg';
    el.emptyTitle.textContent = 'Could not load the register';
    el.emptyText.textContent = 'The database could not be reached. Check your connection and try again.';
  } finally {
    if (seq === requestSeq) setBusy(false);
  }
}

function syncUrl() {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.division) params.set('division', state.division);
  if (state.batch) params.set('batch', state.batch);
  if (state.sort !== 'sr_no') params.set('sort', state.sort);
  if (state.dir !== 'asc') params.set('dir', state.dir);
  if (state.page > 1) params.set('page', state.page);

  const query = params.toString();
  history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
}

function syncControls() {
  el.search.value = state.q;
  el.clearSearch.hidden = !state.q;
  el.division.value = state.division;
  renderBatchFilter();
  el.sort.value = state.sort;
  el.pageSizeSelect.value = String(state.pageSize);
  updateDirLabel();
}

/* ------------------------------------------------------------------ */
/* Student profile                                                     */
/* ------------------------------------------------------------------ */

async function openDetails(srNo) {
  let student = students.find((item) => item.sr_no === srNo);

  if (!student) {
    try {
      const data = await api.student(srNo);
      student = data.student;
    } catch (error) {
      toast(error.status === 404 ? 'Student not found.' : 'Could not load student details.', 'error');
      return;
    }
  }

  active = student;
  rememberViewed(student);

  el.detailsBody.innerHTML = `
    <div class="profile">
      <span class="avatar avatar-lg" data-division="${escapeHtml(student.division)}">${escapeHtml(initialsOf(student.name))}</span>
      <div class="profile-info">
        <p class="profile-name">${escapeHtml(student.name)}</p>
        <p class="profile-meta">${escapeHtml(student.enrollment_no)} · SR No ${formatNumber(student.sr_no)}</p>
        <div class="profile-badges">
          ${divisionBadge(student.division)}
          <span class="badge badge-batch">Batch ${escapeHtml(student.batch)}</span>
          <span class="badge badge-success">Active</span>
        </div>
        <button class="btn btn-soft" type="button" id="favouriteToggle" style="margin-top:12px;min-height:34px;font-size:12.5px">
          <svg class="icon" viewBox="0 0 24 24" fill="${isFavourite(student.sr_no) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 17.6-7.4 4.3 1.9-8.4L.5 8.6l8.5-.7L12 .8l2.9 7.1 8.5.7-6.5 4.9 1.9 8.4Z"/></svg>
          <span id="favouriteLabel">${isFavourite(student.sr_no) ? 'Bookmarked' : 'Bookmark student'}</span>
        </button>
      </div>
    </div>

    <section class="detail-section">
      <h3 class="detail-section-title">Student information</h3>
      <dl class="info-grid">
        <div><dt>Student name</dt><dd>${escapeHtml(student.name)}</dd></div>
        <div><dt>Enrollment number</dt><dd>${escapeHtml(student.enrollment_no)}</dd></div>
        <div><dt>SR number</dt><dd>${formatNumber(student.sr_no)}</dd></div>
        <div><dt>Division</dt><dd>Division ${escapeHtml(student.division)}</dd></div>
      </dl>
    </section>

    <section class="detail-section">
      <h3 class="detail-section-title">Academic information</h3>
      <dl class="info-grid">
        <div><dt>Batch</dt><dd>${escapeHtml(student.batch)}</dd></div>
        <div><dt>Department</dt><dd>Computer Engineering</dd></div>
        <div><dt>Semester</dt><dd>Third Semester</dd></div>
        <div><dt>Academic year</dt><dd>2026–27 (Winter 2026)</dd></div>
      </dl>
    </section>

    <section class="detail-section">
      <h3 class="detail-section-title">Record activity</h3>
      <dl class="info-grid">
        <div><dt>Record created</dt><dd>${student.created_at ? formatDateTime(student.created_at) : 'Not recorded in this database'}</dd></div>
        <div><dt>Last updated</dt><dd>${student.updated_at ? formatDateTime(student.updated_at) : 'Not recorded in this database'}</dd></div>
        <div><dt>Last updated by</dt><dd>${student.updated_by ? '@' + escapeHtml(student.updated_by) : '—'}</dd></div>
        <div><dt>Register</dt><dd>GPG_STUDENT_DATABASE</dd></div>
      </dl>
    </section>`;

  document.getElementById('favouriteToggle')?.addEventListener('click', () => {
    const nowFavourite = toggleFavourite(student);
    const label = document.getElementById('favouriteLabel');
    const svg = document.querySelector('#favouriteToggle svg');
    if (label) label.textContent = nowFavourite ? 'Bookmarked' : 'Bookmark student';
    if (svg) svg.setAttribute('fill', nowFavourite ? 'currentColor' : 'none');
    toast(nowFavourite ? 'Student bookmarked.' : 'Bookmark removed.', nowFavourite ? 'success' : 'info');
  });
openDialog(el.detailsDialog);
}

/* ------------------------------------------------------------------ */
/* Add / edit                                                          */
/* ------------------------------------------------------------------ */

function clearFormErrors() {
  el.form.querySelectorAll('.field-error').forEach((node) => { node.textContent = ''; });
  el.form.querySelectorAll('[aria-invalid]').forEach((node) => node.removeAttribute('aria-invalid'));
  el.formError.hidden = true;
  el.formErrorText.textContent = '';
}

function showFormErrors(errors) {
  let firstInvalid = null;

  for (const [field, message] of Object.entries(errors)) {
    const errorNode = el.form.querySelector(`[data-error-for="${field}"]`);
    if (errorNode) errorNode.textContent = message;
    const input = el.form.querySelector(`[name="${field}"]`);
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      if (!firstInvalid) firstInvalid = input;
    }
  }

  if (firstInvalid) firstInvalid.focus();
}

function validateForm() {
  const errors = {};

  const enrollmentNo = el.enrollment.value.replace(/\D/g, '').trim();
  const name = el.name.value.replace(/\s+/g, ' ').trim().toUpperCase();
  const division = el.divisionInput.value;
  const batch = el.batchInput.value.trim().toUpperCase();

  if (!enrollmentNo) {
    errors.enrollment_no = 'Enrollment number is required.';
  } else if (!ENROLLMENT_PATTERN.test(enrollmentNo)) {
    errors.enrollment_no = 'Enrollment number must be exactly 12 digits.';
  }

  if (!name) {
    errors.name = 'Student name is required.';
  } else if (!NAME_PATTERN.test(name)) {
    errors.name = 'Use letters, spaces and . \' - only.';
  }

  if (!division) {
    errors.division = 'Division is required.';
  } else if (!options.divisions.includes(division)) {
    errors.division = 'Choose a valid division.';
  }

  if (!batch) {
    errors.batch = 'Batch is required.';
  } else if (!BATCH_PATTERN.test(batch)) {
    errors.batch = 'Batch must look like A1, B2 or C3.';
  } else if (division && batch.charAt(0) !== division) {
    errors.batch = `Batch ${batch} does not belong to Division ${division}.`;
  }

  return { errors, values: { enrollment_no: enrollmentNo, name, division, batch } };
}

function setSubmitLabel() {
  el.formSubmitLabel = el.formSubmit.querySelector('#formSubmitLabel') || el.formSubmitLabel;
  const label = editing ? 'Save Changes' : 'Save Student';
  if (el.formSubmitLabel) el.formSubmitLabel.textContent = label;
  el.formSubmit.setAttribute('aria-label', label);
}

function openForm(mode, student = null) {
  editing = mode === 'edit' ? student : null;
  el.form.reset();
  clearFormErrors();

  el.formTitle.textContent = editing ? 'Edit Student' : 'Add Student';
  el.formSubmit.disabled = false;
  el.formIntro.textContent = editing
    ? `Updating SR No ${editing.sr_no}. Enrollment numbers must stay unique.`
    : 'Enrollment numbers must be unique. All fields are required.';

  const division = editing ? editing.division : '';
  el.divisionInput.value = division;
  renderBatchFormOptions(division, editing ? editing.batch : '');

  if (editing) {
    el.name.value = editing.name;
    el.enrollment.value = editing.enrollment_no;
  }

  openDialog(el.formDialog);
  setSubmitLabel();
  setTimeout(() => (editing ? el.name : el.enrollment).focus(), 90);
}

async function submitForm(event) {
  event.preventDefault();
  clearFormErrors();

  const { errors, values } = validateForm();
  if (Object.keys(errors).length > 0) {
    showFormErrors(errors);
    return;
  }

  const wasEditing = Boolean(editing);
  setButtonLoading(el.formSubmit, true, wasEditing ? 'Saving…' : 'Adding…');

  try {
    const response = wasEditing ? await api.update(editing.sr_no, values) : await api.create(values);

    closeDialog(el.formDialog);
    toast(response.message || (wasEditing ? 'Student updated successfully.' : 'Student added successfully.'));
    editing = null;
    active = null;

    await loadOptions();
    resetToFirstPage();
    await loadStudents();
    notifyDataChanged();
  } catch (error) {
    console.error('[save]', error);
    if (error.errors) showFormErrors(error.errors);
    el.formError.hidden = false;
    el.formErrorText.textContent = error.message || 'Could not save the student. Please try again.';
  } finally {
    setButtonLoading(el.formSubmit, false);
    setSubmitLabel();
  }
}

/* ------------------------------------------------------------------ */
/* Delete                                                              */
/* ------------------------------------------------------------------ */

function askDelete(student) {
  if (!student) return;
  pendingDelete = student;
  el.deleteText.innerHTML = `This will permanently remove <strong>${escapeHtml(student.name)}</strong> (${escapeHtml(student.enrollment_no)}) from GPG_STUDENT_DATABASE.`;
  openDialog(el.deleteDialog);
}

async function confirmDelete() {
  if (!pendingDelete) return;
  const student = pendingDelete;
  setButtonLoading(el.confirmDelete, true, 'Deleting…');

  try {
    const response = await api.remove(student.sr_no);
    closeDialog(el.deleteDialog);
    pendingDelete = null;
    active = null;
    toast(response.message || 'Student removed from the database.', 'success');

    await loadOptions();
    await loadStudents();
    notifyDataChanged();
  } catch (error) {
    console.error('[delete]', error);
    toast(error.message || 'Could not delete the student.', 'error');
  } finally {
    setButtonLoading(el.confirmDelete, false);
  }
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function resetFilters() {
  Object.assign(state, { q: '', division: '', batch: '', sort: 'sr_no', dir: 'asc', page: 1 });
  syncControls();
  loadStudents();
}

function bindEvents() {
  const debouncedSearch = debounce(() => {
    state.q = el.search.value.trim();
    resetToFirstPage();
    loadStudents();
  }, 220);

  el.search.addEventListener('input', () => {
    el.clearSearch.hidden = el.search.value.length === 0;
    debouncedSearch();
  });

  el.search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      debouncedSearch.cancel();
      state.q = el.search.value.trim();
      resetToFirstPage();
      loadStudents();
    }
    if (event.key === 'Escape') {
      el.search.value = '';
      el.clearSearch.hidden = true;
      debouncedSearch.cancel();
      state.q = '';
      resetToFirstPage();
      loadStudents();
    }
  });

  el.clearSearch.addEventListener('click', () => {
    el.search.value = '';
    el.clearSearch.hidden = true;
    debouncedSearch.cancel();
    state.q = '';
    resetToFirstPage();
    el.search.focus();
    loadStudents();
  });

  el.division.addEventListener('change', () => {
    state.division = el.division.value;
    renderBatchFilter();
    resetToFirstPage();
    loadStudents();
  });

  el.batch.addEventListener('change', () => {
    state.batch = el.batch.value;
    resetToFirstPage();
    loadStudents();
  });

  el.sort.addEventListener('change', () => {
    state.sort = SORT_KEYS.includes(el.sort.value) ? el.sort.value : 'sr_no';
    resetToFirstPage();
    loadStudents();
  });

  el.dirToggle.addEventListener('click', () => {
    state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    updateDirLabel();
    loadStudents();
  });

  el.reset.addEventListener('click', resetFilters);
  el.resetTop?.addEventListener('click', resetFilters);

  el.emptyReset.addEventListener('click', () => {
    if (students.length === 0 && !state.q && !state.division && !state.batch) {
      openForm('add');
    } else {
      resetFilters();
    }
  });

  el.activeFilters.addEventListener('click', (event) => {
    const button = event.target.closest('[data-clear]');
    if (!button) return;

    const field = button.dataset.clear;
    if (field === 'q') {
      state.q = '';
      el.search.value = '';
      el.clearSearch.hidden = true;
    } else if (field === 'division') {
      state.division = '';
      renderBatchFilter();
    } else if (field === 'batch') {
      state.batch = '';
    }

    resetToFirstPage();
    syncControls();
    loadStudents();
  });

  el.table.querySelectorAll('.sort-btn, .th-label[data-sort]').forEach((button) => {
    button.addEventListener('click', (event) => {
      const key = button.dataset.sort;
      if (!key || !SORT_KEYS.includes(key)) return;
      event.preventDefault();

      if (state.sort === key) {
        state.dir = state.dir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sort = key;
        state.dir = 'asc';
      }

      state.page = 1;
      renderSortState();
      loadStudents();
    });
  });

  /* Bulk selection is read-only: it exports/prints, it never edits records. */
  [el.rows, el.cards].forEach((container) => {
    container?.addEventListener('change', (event) => {
      const checkbox = event.target.closest('[data-select]');
      if (!checkbox) return;
      event.stopPropagation();
      toggleSelected(Number(checkbox.dataset.select), checkbox.checked);
    });
    container?.addEventListener('click', (event) => {
      if (event.target.closest('[data-select]')) event.stopPropagation();
    });
  });

  el.selectAllTop?.addEventListener('change', () => {
    visibleStudents().forEach((student) => {
      if (el.selectAllTop.checked) state.selected.add(student.sr_no);
      else state.selected.delete(student.sr_no);
    });
    renderStudents();
  });

  el.bulkClear?.addEventListener('click', () => {
    clearSelection();
    toast('Selection cleared.', 'info');
  });
  el.bulkExportCsv?.addEventListener('click', () => bulkExport('csv'));
  el.bulkExportExcel?.addEventListener('click', () => bulkExport('excel'));
  el.bulkPrint?.addEventListener('click', () => bulkExport('print'));
  el.bulkSelectAll?.addEventListener('click', () => {
    const count = matched;
    students.forEach((student) => state.selected.add(student.sr_no));
    state.selected = new Set(students.map((student) => student.sr_no));
    syncBulkBar();
    toast("All " + count + " matching record(s) selected. Bulk actions only export or print.", 'info');
  });

  el.pagination.addEventListener('click', (event) => {
    const button = event.target.closest('[data-page]');
    if (!button) return;

    const value = button.dataset.page;
    const pages = totalPages();

    if (value === 'prev') state.page = Math.max(1, state.page - 1);
    else if (value === 'next') state.page = Math.min(pages, state.page + 1);
    else {
      const target = Number.parseInt(value, 10);
      if (Number.isInteger(target)) state.page = target;
    }

    renderPageControls();
    renderStudents();
    syncUrl();
    el.tablePanel.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  el.pageSizeSelect.addEventListener('change', () => {
    const size = PAGE_SIZES.includes(Number(el.pageSizeSelect.value)) ? Number(el.pageSizeSelect.value) : 10;
    state.pageSize = size;
    state.page = 1;
    try { localStorage.setItem(PREFS_KEY, String(size)); } catch { /* storage unavailable */ }
    renderStudents();
    syncUrl();
  });

  const openFromRow = (target) => {
    if (target.closest && target.closest('[data-action]')) return;
    const row = target.closest('[data-sr]');
    if (row) openDetails(Number(row.dataset.sr));
  };

  el.rows.addEventListener('click', (event) => openFromRow(event.target));
  el.rows.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      if (event.target.closest('[data-action]')) return;
      event.preventDefault();
      openFromRow(event.target);
    }
  });
  el.cards.addEventListener('click', (event) => openFromRow(event.target));

  const handleAction = (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;

    const srNo = Number(button.dataset.sr);
    const student = students.find((item) => item.sr_no === srNo);
    if (!student) return;

    event.stopPropagation();

    if (button.dataset.action === 'view') openDetails(student.sr_no);
    if (button.dataset.action === 'edit') {
      closeDialog(el.detailsDialog);
      openForm('edit', student);
    }
    if (button.dataset.action === 'delete') {
      closeDialog(el.detailsDialog);
      askDelete(student);
    }
  };

  el.rows.addEventListener('click', handleAction);
  el.cards.addEventListener('click', handleAction);

  document.querySelectorAll('[data-add-student]').forEach((button) => {
    button.addEventListener('click', () => openForm('add'));
  });

  el.editFromDetails.addEventListener('click', () => {
    if (!active) return;
    const student = active;
    closeDialog(el.detailsDialog);
    openForm('edit', student);
  });

  el.deleteFromDetails.addEventListener('click', () => {
    if (!active) return;
    const student = active;
    closeDialog(el.detailsDialog);
    askDelete(student);
  });

  el.confirmDelete.addEventListener('click', confirmDelete);

  el.form.addEventListener('submit', submitForm);

  el.enrollment.addEventListener('input', () => {
    const digits = el.enrollment.value.replace(/\D/g, '').slice(0, 12);
    if (el.enrollment.value !== digits) el.enrollment.value = digits;
    el.enrollment.removeAttribute('aria-invalid');
  });

  el.name.addEventListener('blur', () => {
    el.name.value = el.name.value.replace(/\s+/g, ' ').trim().toUpperCase();
  });

  [el.name, el.divisionInput, el.batchInput].forEach((input) => {
    input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
    input.addEventListener('change', () => input.removeAttribute('aria-invalid'));
  });

  el.divisionInput.addEventListener('change', () => {
    renderBatchFormOptions(el.divisionInput.value, '');
  });
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function readUrl() {
  const params = new URLSearchParams(window.location.search);

  state.q = params.get('q') || '';

  const division = (params.get('division') || '').toUpperCase();
  state.division = options.divisions.includes(division) ? division : '';

  const batch = (params.get('batch') || '').toUpperCase();
  state.batch = BATCH_PATTERN.test(batch) ? batch : '';

  const sort = params.get('sort');
  state.sort = SORT_KEYS.includes(sort) ? sort : 'sr_no';
  state.dir = params.get('dir') === 'desc' ? 'desc' : 'asc';

  const page = Number.parseInt(params.get('page'), 10);
  state.page = Number.isInteger(page) && page > 0 ? page : 1;
}

async function init() {
  setupDialogs();
  await appReady;
  bindEvents();
  await loadOptions();
  readUrl();
  syncControls();

  // Capture deep links before loadStudents() syncs the query string.
  const params = new URLSearchParams(window.location.search);
  const deepLinkSr = Number.parseInt(params.get('sr'), 10);
  const openAddOnLoad = window.location.hash === '#add';

  await loadStudents();

  if (openAddOnLoad) {
    openForm('add');
  } else if (Number.isInteger(deepLinkSr) && deepLinkSr > 0) {
    openDetails(deepLinkSr);
  }
}

init();