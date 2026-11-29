/**
 * Student import: file pick / drag-drop, server-side preview with per-row
 * classification, explicit confirmation, then the summary from the commit.
 */

import { api } from './api.js';
import { appReady, notifyDataChanged } from './app.js';
import { escapeHtml, formatNumber, setButtonLoading, toast } from './ui.js';

const state = {
  filename: 'students.csv',
  rows: [],
  summary: { total: 0, valid: 0, invalid: 0, duplicate: 0 },
};

const el = {
  dropzone: document.getElementById('dropzone'),
  dropTitle: document.getElementById('dropTitle'),
  fileInput: document.getElementById('fileInput'),
  preview: document.getElementById('previewPanel'),
  previewSummary: document.getElementById('previewSummary'),
  filePill: document.getElementById('filePill'),
  summary: document.getElementById('importSummary'),
  rows: document.getElementById('importRows'),
  cancel: document.getElementById('cancelImport'),
  confirm: document.getElementById('confirmImport'),
  confirmLabel: document.getElementById('confirmLabel'),
  result: document.getElementById('resultPanel'),
  resultSummary: document.getElementById('resultSummary'),
  resultSummary2: document.getElementById('resultSummary2'),
  template: document.getElementById('templateButton'),
};

const STATUS_BADGE = {
  valid: '<span class="badge badge-success">Ready to import</span>',
  invalid: '<span class="badge badge-warn">Invalid</span>',
  duplicate: '<span class="badge badge-neutral">Duplicate</span>',
};

function renderSummary() {
  el.summary.innerHTML = `
    <div class="summary-tile"><span>Rows parsed</span><strong>${formatNumber(state.summary.total)}</strong></div>
    <div class="summary-tile" data-tone="valid"><span>Ready to import</span><strong>${formatNumber(state.summary.valid)}</strong></div>
    <div class="summary-tile" data-tone="invalid"><span>Invalid</span><strong>${formatNumber(state.summary.invalid)}</strong></div>
    <div class="summary-tile" data-tone="duplicate"><span>Duplicates</span><strong>${formatNumber(state.summary.duplicate)}</strong></div>`;
}

function renderRows() {
  el.rows.innerHTML = state.rows.map((row) => `
    <tr>
      <td>${row.line}</td>
      <td>${escapeHtml(row.enrollment_no || '—')}</td>
      <td>${escapeHtml(row.name || '—')}</td>
      <td>${escapeHtml(row.division || '—')}</td>
      <td>${escapeHtml(row.batch || '—')}</td>
      <td>
        ${STATUS_BADGE[row.status] || STATUS_BADGE.invalid}
        ${row.errors && row.errors.length ? `<p class="row-errors">${escapeHtml(row.errors.join(' · '))}</p>` : ''}
      </td>
    </tr>`).join('');
}

async function handleFile(file) {
  if (!file) return;

  if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv') {
    toast(('Only CSV files can be imported.', 'error');
    return;
  }

  if (file.size > 2 * 1024 * 1024) {
    toast(('CSV files are limited to 2 MB.', 'error');
    return;
  }

  const content = await file.text();
  state.filename = file.name;

  try {
    const data = await api.importParse(content, file.name);
    state.rows = data.rows;
    state.summary = data.summary;

    el.preview.hidden = false;
    el.result.hidden = true;
    el.filePill.textContent = file.name;
    el.previewSummary.textContent = `${formatNumber(data.summary.total)} row(s) parsed from ${file.name}`;
    el.confirmLabel.textContent = data.summary.valid > 0
      ? `Import ${formatNumber(data.summary.valid)} valid record${data.summary.valid === 1 ? '' : 's'}`
      : 'Nothing to import';
    el.confirm.disabled = data.summary.valid === 0;
    el.dropTitle.textContent = `${file.name} · ${formatNumber(data.summary.total)} row(s)`;

    renderSummary();
    renderRows();

    if (data.summary.valid === 0) {
      toast(('No importable rows were found in this file.', 'error');
    } else {
      toast((`Parsed ${formatNumber(data.summary.valid)} row(s) ready to import.`, 'info');
    }
  } catch (error) {
    console.error('[import]', error);
    toast((error.message || 'Could not read that CSV file.', 'error');
  }
}

function bindEvents() {
  el.dropzone.addEventListener('click', () => el.fileInput.click());
  el.dropzone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      el.fileInput.click();
    }
  });

  el.fileInput.addEventListener('change', () => handleFile(el.fileInput.files?.[0]));

  ['dragenter', 'dragover'].forEach((type) => {
    el.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      el.dropzone.classList.add('is-dragging');
    });
  });
  ['dragleave', 'drop'].forEach((type) => {
    el.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      el.dropzone.classList.remove('is-dragging');
    });
  });
  el.dropzone.addEventListener('drop', (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  });

  el.cancel.addEventListener('click', () => {
    state.rows = [];
    state.summary = { total: 0, valid: 0, invalid: 0, duplicate: 0 };
    el.preview.hidden = true;
    el.dropTitle.textContent = 'Drop a CSV file here, or click to browse';
    el.fileInput.value = '';
  });

  el.confirm.addEventListener('click', async () => {
    const approved = state.rows.filter((row) => row.status === 'valid');
    if (approved.length === 0) return;

    if (!window.confirm(`Import ${approved.length} student record(s)?\n\nExisting records are never modified.`)) return;

    setButtonLoading(el.confirm, true, 'Importing…');

    try {
      const result = await api.importCommit(approved);
      el.result.hidden = false;
      el.resultSummary.textContent = result.message;
      el.resultSummary2.innerHTML = `
        <div class="summary-tile" data-tone="valid"><span>Inserted</span><strong>${formatNumber(result.inserted)}</strong></div>
        <div class="summary-tile"><span>Skipped</span><strong>${formatNumber(result.skipped)}</strong></div>`;
      el.preview.hidden = true;
      toast((result.message, result.inserted > 0 ? 'success' : 'info');
      notifyDataChanged();
    } catch (error) {
      console.error('[import]', error);
      toast((error.message || 'The import could not be completed.', 'error');
    } finally {
      setButtonLoading(el.confirm, false);
      el.confirmLabel.textContent = 'Import valid records';
    }
  });

  el.template.addEventListener('click', () => {
    const template = [
      'enrollment_no,name,division,batch',
      '256230307301,PATEL EXAMPLE NAME,A,A1',
      '256230307302,SHAH DEMO STUDENT,B,B2',
    ].join('\n');
    const blob = new Blob([`\uFEFF${template}\n`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'gpg-import-template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast(('Template downloaded.', 'success');
  });
}

async function init() {
  await appReady;
  bindEvents();
}

init();