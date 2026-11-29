'use strict';

/**
 * Student import engine (CSV).
 *
 * Always preview-then-commit: parsing validates every row and classifies it as
 * valid / missing-field / duplicate, and the commit step only ever INSERTs new
 * records inside a single transaction. Existing records are never modified.
 */

const config = require('./config');
const db = require('./db');

const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const ENROLLMENT_PATTERN = /^\d{12}$/;
const BATCH_PATTERN = /^[A-C][1-9]$/;
const MAX_ROWS = 1000;

/** Splits one CSV line, honouring double-quoted fields. */
function splitLine(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (inQuotes) {
      if (char === '"') {
        if (line[index + 1] === '"') { current += '"'; index += 1; } else { inQuotes = false; }
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"') { inQuotes = true; continue; }
    if (char === ',') { cells.push(current); current = ''; continue; }
    current += char;
  }
  cells.push(current);
  return cells.map((cell) => normalize(cell));
}

/** Maps arbitrary headers onto the five expected columns. */
function detectColumns(headerCells) {
  const map = {};
  headerCells.forEach((cell, index) => {
    const key = cell.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (key === 'srno' || key === 'sr' || key === 'serialno' || key === 'serialnumber') map.sr_no = index;
    if (key === 'enrollmentno' || key === 'enrollmentnumber' || key === 'enrollment' || key === 'enrollno') map.enrollment_no = index;
    if (key === 'name' || key === 'studentname') map.name = index;
    if (key === 'division' || key === 'div') map.division = index;
    if (key === 'batch') map.batch = index;
  });
  if (map.name === undefined || map.enrollment_no === undefined) return null;
  return map;
}

async function parse(text) {
  const lines = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));

  if (lines.length === 0) {
    return { rows: [], summary: blank(0), error: 'The file contains no data rows.' };
  }

  let columns = null;
  let start = 0;

  const firstCells = splitLine(lines[0]);
  const detected = detectColumns(firstCells);
  if (detected) {
    columns = detected;
  } else {
    // Headerless fallback: assume the canonical order SR, ENROLLMENT, NAME, DIV, BATCH
    columns = { enrollment_no: 1, name: 2, division: 3, batch: 4, sr_no: 0 };
    start = 0;
  }

  if (start === 0 && !detected) start = 0;

  const dataLines = detected ? lines.slice(1) : lines;
  const limited = dataLines.slice(0, MAX_ROWS);

  // Existing enrollment numbers (single query, loaded once)
  const existing = await db.query('SELECT ENROLLMENT_NO, SR_NO FROM GPG_STUDENT_DATABASE');
  const existingEnrollments = new Set(
    existing.rows.map((row) => normalize(row.enrollment_no ?? row.ENROLLMENT_NO)),
  );
  const existingSrNos = new Set(
    existing.rows.map((row) => Number(row.sr_no ?? row.SR_NO)),
  );
  const seenInFile = new Map();

  const rows = [];

  for (let index = 0; index < limited.length; index += 1) {
    const line = limited[index];
    const cells = splitLine(line);
    const lineNumber = index + (detected ? 2 : 1);

    const raw = {
      sr_no: columns.sr_no === undefined ? '' : (cells[columns.sr_no] || ''),
      enrollment_no: columns.enrollment_no === undefined ? '' : (cells[columns.enrollment_no] || ''),
      name: columns.name === undefined ? '' : (cells[columns.name] || ''),
      division: columns.division === undefined ? '' : (cells[columns.division] || '').toUpperCase(),
      batch: columns.batch === undefined ? '' : (cells[columns.batch] || '').toUpperCase(),
    };

    const errors = [];
    if (!raw.enrollment_no) errors.push('Enrollment number is missing.');
    else if (!ENROLLMENT_PATTERN.test(raw.enrollment_no)) errors.push('Enrollment number must be exactly 12 digits.');

    if (!raw.name) errors.push('Student name is missing.');
    else if (!/^[A-Z][A-Z .'-]*$/.test(raw.name)) errors.push('Name must use letters, spaces and . \' - only.');

    if (!raw.division) errors.push('Division is missing.');
    else if (!config.divisions.includes(raw.division)) errors.push('Division must be A, B or C.');

    if (!raw.batch) errors.push('Batch is missing.');
    else if (!BATCH_PATTERN.test(raw.batch)) errors.push('Batch must look like A1, B2 or C3.');
    else if (raw.division && raw.batch.charAt(0) !== raw.division) {
      errors.push(`Batch ${raw.batch} does not belong to Division ${raw.division}.`);
    }

    let status = 'valid';
    if (errors.length > 0) status = 'invalid';
    else if (existingEnrollments.has(raw.enrollment_no)) status = 'duplicate';
    else if (seenInFile.has(raw.enrollment_no)) status = 'duplicate';
    else if (raw.sr_no && (!/^\d+$/.test(raw.sr_no) || existingSrNos.has(Number(raw.sr_no)))) status = 'duplicate';

    if (status === 'valid') seenInFile.set(raw.enrollment_no, lineNumber);

    rows.push({
      line: lineNumber,
      sr_no: raw.sr_no,
      enrollment_no: raw.enrollment_no,
      name: raw.name,
      division: raw.division,
      batch: raw.batch,
      status,
      errors,
    });
  }

  return { rows, summary: summarise(rows) };
}

function summarise(rows) {
  const summary = { total: rows.length, valid: 0, invalid: 0, duplicate: 0 };
  for (const row of rows) {
    if (row.status === 'valid') summary.valid += 1;
    else if (row.status === 'duplicate') summary.duplicate += 1;
    else summary.invalid += 1;
  }
  return summary;
}

function blank(total) {
  return { total, valid: 0, invalid: 0, duplicate: 0 };
}

/**
 * Inserts the approved rows. Uses one transaction and skips anything that is
 * no longer valid or no longer unique (guards against stale previews).
 */
async function commit(rows, actor = 'administrator') {
  const approved = Array.isArray(rows) ? rows : [];
  const clean = approved
    .filter((row) => row && row.status === 'valid')
    .map((row) => ({
      sr_no: /^\d+$/.test(String(row.sr_no || '')) ? Number(row.sr_no) : null,
      enrollment_no: normalize(row.enrollment_no),
      name: normalize(row.name).toUpperCase(),
      division: normalize(row.division).toUpperCase(),
      batch: normalize(row.batch).toUpperCase(),
    }))
    .slice(0, MAX_ROWS);

  const created = new Date().toISOString();
  const inserted = [];
  const skipped = approved.length - clean.length;

  await db.transaction(async (run) => {
    for (const row of clean) {
      const duplicate = await run(
        'SELECT SR_NO FROM GPG_STUDENT_DATABASE WHERE ENROLLMENT_NO = ?',
        [row.enrollment_no],
      );
      if (duplicate.rows.length > 0) continue;

      let srNo = row.sr_no;
      if (srNo !== null) {
        const clash = await run('SELECT SR_NO FROM GPG_STUDENT_DATABASE WHERE SR_NO = ?', [srNo]);
        if (clash.rows.length > 0) srNo = null;
      }
      if (srNo === null) {
        const next = await run('SELECT COALESCE(MAX(SR_NO), 0) + 1 AS next_sr FROM GPG_STUDENT_DATABASE');
        srNo = Number(next.rows[0].next_sr ?? next.rows[0].NEXT_SR);
      }

      await run(
        `INSERT INTO GPG_STUDENT_DATABASE (SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH, CREATED_AT)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [srNo, row.enrollment_no, row.name, row.division, row.batch, created],
      );

      inserted.push({ sr_no: srNo, row });
    }
  });

  return {
    inserted: inserted.map((item) => item.row),
    insertedCount: inserted.length,
    skipped,
  };
}

module.exports = { parse, commit, summarise };