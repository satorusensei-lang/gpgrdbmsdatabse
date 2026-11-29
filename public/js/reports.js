/**
 * Report builder: chooses a scope, previews the exact database rows and
 * downloads PDF / Excel / CSV / SQL output from the server endpoints.
 */

import { api } from './api.js';
import { appReady } from './app.js';
import { escapeHtml, formatNumber } from './ui.js';

const state = { scope: 'all', value: '' };

const el = {
  options: document.getElementById('reportOptions'),
  pill: document.getElementById('recordPill'),
  previewBody: document.getElementById('previewBody'),
  previewCount: document.getElementById('previewCount'),
  pdf: document.getElementById('generatePdf'),
  excel: document.getElementById('generateExcel'),
  csv: document.getElementById('generateCsv'),
  printLink: document.getElementById('printLink'),
  backup: document.getElementById('downloadBackup'),
};

const DIVISION_CLASS = { A: 'badge-a', B: 'badge-b', C: 'badge-c' };

function scopeLabel() {
  if (state.scope === 'division') return `Division ${state.value}`;
  if (state.scope === 'batch') return `Batch ${state.value}`;
  if (state.scope === 'enrollment') return 'Enrollment number list';
  return 'Complete student list';
}

function query() {
  const params = new URLSearchParams();
  params.set('scope', state.scope);
  if (state.value) params.set('value', state.value);
  return params;
}

function download(path, filename) {
  const link = document.createElement('a');
  link.href = `${path}${path.includes('?') ? '&' : '?'}_=${Date.now()}`;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function loadPreview() {
  el.previewBody.innerHTML = '<tr><td colspan="5"><div class="skeleton skeleton-row"></div></td></tr>';

  try {
    const params = query();
    const response = await fetch(`/api/reports/csv?${params.toString()}`, {
      credentials: 'same-origin',
    });
    if (!response.ok) throw new Error('Preview failed');

    const text = await response.text();
    const rows = text.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));

    const records = rows.slice(1).map((line) => line.split(','));
    el.previewCount.textContent = `${formatNumber(records.length)} records`;
    el.pill.textContent = scopeLabel();

    if (records.length === 0) {
      el.previewBody.innerHTML = '<tr><td colspan="5">No records in this scope.</td></tr>';
      return;
    }

    el.previewBody.innerHTML = records.slice(0, 25).map((row) => `
      <tr>
        <td>${escapeHtml(row[0])}</td>
        <td>${escapeHtml(row[1])}</td>
        <td>${escapeHtml(row[2])}</td>
        <td><span class="badge ${DIVISION_CLASS[row[3]] || 'badge-neutral'}">${escapeHtml(row[3])}</span></td>
        <td><span class="badge badge-batch">${escapeHtml(row[4])}</span></td>
      </tr>`).join('') + (records.length > 25
      ? `<tr><td colspan="5" style="color:var(--muted);font-size:12px">…and ${formatNumber(records.length - 25)} more record(s) in the full report</td></tr>`
      : '');
  } catch (error) {
    console.error('[reports]', error);
    el.previewBody.innerHTML = '<tr><td colspan="5">Could not load the preview. Check your connection.</td></tr>';
  }
}

function bindEvents() {
  el.options.addEventListener('click', (event) => {
    const option = event.target.closest('[data-scope]');
    if (!option) return;
    el.options.querySelectorAll('.report-option').forEach((node) => node.classList.remove('is-active'));
    option.classList.add('is-active');
    state.scope = option.dataset.scope;
    state.value = option.dataset.value || '';
    loadPreview();
  });

  el.pdf.addEventListener('click', () => {
    const params = query();
    download(`/api/reports/students?${params.toString()}`, `${state.scope}-${state.value || 'all'}-report.pdf`);
  });

  el.excel.addEventListener('click', () => {
    const params = query();
    download(`/api/reports/excel?${params.toString()}`, `${state.scope}-${state.value || 'all'}-students.xls`);
  });

  el.csv.addEventListener('click', () => {
    const params = query();
    download(`/api/reports/csv?${params.toString()}`, `${state.scope}-${state.value || 'all'}-students.csv`);
  });

  el.backup.addEventListener('click', () => {
    download('/api/backup', `gpg-student-backup-${new Date().toISOString().slice(0, 10)}.sql`);
  });
}

async function init() {
  await appReady;
  bindEvents();
  loadPreview();
}

init();