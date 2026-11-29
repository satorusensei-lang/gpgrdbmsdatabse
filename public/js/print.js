/**
 * Printable student list. Renders a clean institutional table and hands over
 * to the browser print dialog (which produces the PDF via the OS driver).
 */

import { api } from './api.js';
import { appReady } from './app.js';
import { escapeHtml, formatNumber } from './ui.js';

const state = { scope: 'all', value: '', students: [] };

const el = {
  body: document.getElementById('printBody'),
  count: document.getElementById('printCount'),
  meta: document.getElementById('printMeta'),
  scopeButton: document.getElementById('scopeSelect'),
  printButton: document.getElementById('printButton'),
};

const CYCLES = [
  { label: 'All students', scope: 'all', value: '' },
  { label: 'Division A', scope: 'division', value: 'A' },
  { label: 'Division B', scope: 'division', value: 'B' },
  { label: 'Division C', scope: 'division', value: 'C' },
  { label: 'Batch A1', scope: 'batch', value: 'A1' },
  { label: 'Batch A2', scope: 'batch', value: 'A2' },
  { label: 'Batch A3', scope: 'batch', value: 'A3' },
  { label: 'Batch B1', scope: 'batch', value: 'B1' },
  { label: 'Batch B2', scope: 'batch', value: 'B2' },
  { label: 'Batch C1', scope: 'batch', value: 'C1' },
  { label: 'Batch C2', scope: 'batch', value: 'C2' },
];

let cycleIndex = 0;

function render() {
  if (state.students.length === 0) {
    el.body.innerHTML = '<tr><td colspan="5">No records in this scope.</td></tr>';
    return;
  }

  el.body.innerHTML = state.students.map((student) => `
    <tr>
      <td>${student.sr_no}</td>
      <td>${escapeHtml(student.enrollment_no)}</td>
      <td>${escapeHtml(student.name)}</td>
      <td>${escapeHtml(student.division)}</td>
      <td>${escapeHtml(student.batch)}</td>
    </tr>`).join('');
}

async function load() {
  el.body.innerHTML = '<tr><td colspan="5"><div class="skeleton skeleton-row"></div></td></tr>';

  try {
    const params = {};
    if (state.scope === 'division') params.division = state.value;
    if (state.scope === 'batch') params.batch = state.value;

    const data = await api.students({ ...params, sort: 'sr_no', dir: 'asc' });
    state.students = data.students;

    const option = CYCLES[cycleIndex];
    el.scopeButton.textContent = option.label;
    el.count.textContent = `${formatNumber(state.students.length)} record(s) · ${option.label}`;
    el.meta.textContent = `Report generated: ${new Date().toLocaleString('en-IN')} · ${formatNumber(state.students.length)} records`;

    render();
  } catch (error) {
    console.error('[print]', error);
    el.body.innerHTML = '<tr><td colspan="5">Could not load the student list.</td></tr>';
  }
}

function bindEvents() {
  el.scopeButton.addEventListener('click', () => {
    cycleIndex = (cycleIndex + 1) % CYCLES.length;
    const option = CYCLES[cycleIndex];
    state.scope = option.scope;
    state.value = option.value;
    load();
  });

  el.printButton.addEventListener('click', () => window.print());
  window.addEventListener('afterprint', () => window.scrollTo({ top: 0 }));
}

async function init() {
  await appReady;
  bindEvents();
  load();
}

init();