'use strict';

const express = require('express');
const db = require('./db');
const config = require('./config');
const { ValidationError, validateStudent, normalizeText } = require('./validation');
const activity = require('./activity');
const reports = require('./exports');
const importer = require('./import');

const router = express.Router();

const SORT_COLUMNS = {
  sr_no: 'SR_NO',
  enrollment_no: 'ENROLLMENT_NO',
  name: 'NAME',
  division: 'DIVISION',
  batch: 'BATCH',
};

const asyncHandler = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

const isUniqueViolation = (error) => Boolean(
  error && (
    error.code === '23505'
    || error.code === 'SQLITE_CONSTRAINT_UNIQUE'
    || /UNIQUE constraint failed/i.test(error.message || '')
  ),
);

async function findStudent(srNo) {
  const { rows } = await db.query(
    'SELECT SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH FROM GPG_STUDENT_DATABASE WHERE SR_NO = ?',
    [srNo],
  );
  return rows[0] || null;
}

async function findStudentFull(srNo) {
  const { rows } = await db.query(
    `SELECT SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH, CREATED_AT, UPDATED_AT, UPDATED_BY
       FROM GPG_STUDENT_DATABASE WHERE SR_NO = ?`,
    [srNo],
  );
  return rows[0] || null;
}

function parseSrNo(value) {
  const srNo = Number.parseInt(value, 10);
  return Number.isInteger(srNo) && srNo > 0 ? srNo : null;
}

function actorOf(req) {
  return req.user ? req.user.username : 'administrator';
}

function mapStudent(row) {
  return {
    sr_no: Number(row.sr_no ?? row.SR_NO),
    enrollment_no: String(row.enrollment_no ?? row.ENROLLMENT_NO),
    name: String(row.name ?? row.NAME),
    division: String(row.division ?? row.DIVISION).trim(),
    batch: String(row.batch ?? row.BATCH).trim(),
  };
}

function mapStudentFull(row) {
  return {
    ...mapStudent(row),
    created_at: row.created_at ?? row.CREATED_AT ?? null,
    updated_at: row.updated_at ?? row.UPDATED_AT ?? null,
    updated_by: row.updated_by ?? row.UPDATED_BY ?? null,
  };
}

function timestamp() {
  return new Date().toISOString();
}

/* Field-level diffs so the activity log records what actually changed. */
function diffStudents(before, after) {
  const changes = [];
  for (const field of ['enrollment_no', 'name', 'division', 'batch']) {
    if (before[field] !== after[field]) {
      changes.push(`${field}: ${before[field]} -> ${after[field]}`);
    }
  }
  return changes;
}

/* ------------------------------------------------------------------ */
/* Reference data                                                      */
/* ------------------------------------------------------------------ */

router.get('/options', asyncHandler(async (req, res) => {
  const { rows } = await db.query(
    `SELECT BATCH, DIVISION, COUNT(*) AS total
       FROM GPG_STUDENT_DATABASE
      GROUP BY BATCH, DIVISION
      ORDER BY BATCH`,
  );

  res.json({
    divisions: config.divisions,
    batches: rows.map((row) => ({
      batch: String(row.batch ?? row.BATCH).trim(),
      division: String(row.division ?? row.DIVISION).trim(),
      count: Number(row.total ?? row.TOTAL),
    })),
    semester: config.semester,
    academicYear: config.academicYear,
    term: config.term,
  });
}));

/* ------------------------------------------------------------------ */
/* Dashboard statistics                                                */
/* ------------------------------------------------------------------ */

router.get('/stats', asyncHandler(async (req, res) => {
  const [totalResult, divisionResult, batchResult] = await Promise.all([
    db.query('SELECT COUNT(*) AS total FROM GPG_STUDENT_DATABASE'),
    db.query(
      `SELECT DIVISION, COUNT(*) AS total
         FROM GPG_STUDENT_DATABASE
        GROUP BY DIVISION
        ORDER BY DIVISION`,
    ),
    db.query(
      `SELECT BATCH, DIVISION, COUNT(*) AS total
         FROM GPG_STUDENT_DATABASE
        GROUP BY BATCH, DIVISION
        ORDER BY BATCH`,
    ),
  ]);

  const total = Number(totalResult.rows[0].total || 0);
  const divisionCounts = new Map(
    divisionResult.rows.map((row) => [
      String(row.division ?? row.DIVISION).trim(),
      Number(row.total ?? row.TOTAL),
    ]),
  );

  const divisions = config.divisions.map((division) => ({
    division,
    count: divisionCounts.get(division) || 0,
    percent: total > 0 ? Math.round(((divisionCounts.get(division) || 0) / total) * 1000) / 10 : 0,
  }));

  const batches = batchResult.rows.map((row) => {
    const count = Number(row.total ?? row.TOTAL);
    return {
      batch: String(row.batch ?? row.BATCH).trim(),
      division: String(row.division ?? row.DIVISION).trim(),
      count,
      percent: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
    };
  });

  res.json({
    total,
    divisionTotal: divisions.filter((item) => item.count > 0).length,
    batchTotal: batches.length,
    divisions,
    batches,
    meta: {
      institute: config.institute,
      department: config.department,
      semester: config.semester,
      academicYear: config.academicYear,
      term: config.term,
      table: config.tableName,
      part: config.part,
    },
  });
}));

/* ------------------------------------------------------------------ */
/* Students                                                            */
/* ------------------------------------------------------------------ */

router.get('/students', asyncHandler(async (req, res) => {
  const q = normalizeText(req.query.q).toUpperCase();
  const division = normalizeText(req.query.division).toUpperCase();
  const batch = normalizeText(req.query.batch).toUpperCase();
  const sortKey = Object.prototype.hasOwnProperty.call(SORT_COLUMNS, req.query.sort)
    ? req.query.sort
    : 'sr_no';
  const direction = String(req.query.dir).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const sortColumn = SORT_COLUMNS[sortKey];

  const conditions = [];
  const params = [];

  if (q) {
    if (/^\d+$/.test(q)) {
      // Numeric queries also match SR numbers, e.g. "45" finds SR No 45.
      conditions.push('(UPPER(NAME) LIKE ? OR ENROLLMENT_NO LIKE ? OR CAST(SR_NO AS TEXT) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    } else {
      conditions.push('(UPPER(NAME) LIKE ? OR ENROLLMENT_NO LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
  }
  if (division && config.divisions.includes(division)) {
    conditions.push('DIVISION = ?');
    params.push(division);
  }
  if (batch) {
    conditions.push('BATCH = ?');
    params.push(batch);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const orderClause = sortKey === 'sr_no'
    ? `ORDER BY SR_NO ${direction}`
    : `ORDER BY ${sortColumn} ${direction}, SR_NO ASC`;

  const [rowsResult, totalResult] = await Promise.all([
    db.query(
      `SELECT SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH, CREATED_AT, UPDATED_AT, UPDATED_BY
         FROM GPG_STUDENT_DATABASE
        ${whereClause}
        ${orderClause}
        LIMIT 1000`,
      params,
    ),
    db.query('SELECT COUNT(*) AS total FROM GPG_STUDENT_DATABASE'),
  ]);

  const students = rowsResult.rows.map((row) => ({
    sr_no: Number(row.sr_no ?? row.SR_NO),
    enrollment_no: String(row.enrollment_no ?? row.ENROLLMENT_NO),
    name: String(row.name ?? row.NAME),
    division: String(row.division ?? row.DIVISION).trim(),
    batch: String(row.batch ?? row.BATCH).trim(),
    created_at: row.created_at ?? row.CREATED_AT ?? null,
    updated_at: row.updated_at ?? row.UPDATED_AT ?? null,
    updated_by: row.updated_by ?? row.UPDATED_BY ?? null,
  }));

  res.json({
    students,
    count: students.length,
    total: Number(totalResult.rows[0].total || 0),
    sort: { by: sortKey, dir: direction.toLowerCase() },
  });
}));

router.get('/students/:srNo', asyncHandler(async (req, res) => {
  const srNo = parseSrNo(req.params.srNo);
  const student = srNo ? await findStudent(srNo) : null;

  if (!student) {
    return res.status(404).json({ error: 'Student not found.' });
  }

  return res.json({
    student: mapStudent(student),
  });
}));

router.post('/students', asyncHandler(async (req, res) => {
  const data = validateStudent(req.body);

  const duplicate = await db.query(
    'SELECT SR_NO FROM GPG_STUDENT_DATABASE WHERE ENROLLMENT_NO = ?',
    [data.enrollment_no],
  );
  if (duplicate.rows.length > 0) {
    return res.status(409).json({
      error: 'Duplicate enrollment number.',
      errors: { enrollment_no: `Enrollment number ${data.enrollment_no} already exists.` },
    });
  }

  const nextResult = await db.query(
    'SELECT COALESCE(MAX(SR_NO), 0) + 1 AS next_sr FROM GPG_STUDENT_DATABASE',
  );
  const nextSrNo = Number(nextResult.rows[0].next_sr ?? nextResult.rows[0].NEXT_SR);

  try {
    await db.query(
      `INSERT INTO GPG_STUDENT_DATABASE (SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH, CREATED_AT)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [nextSrNo, data.enrollment_no, data.name, data.division, data.batch, timestamp()],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return res.status(409).json({
        error: 'Duplicate enrollment number.',
        errors: { enrollment_no: `Enrollment number ${data.enrollment_no} already exists.` },
      });
    }
    throw error;
  }

  await activity.record('create', {
    srNo: nextSrNo,
    enrollmentNo: data.enrollment_no,
    summary: `Added ${data.name} (${data.enrollment_no}) to Division ${data.division}, Batch ${data.batch}`,
    actor: actorOf(req),
  });

  const created = await findStudentFull(nextSrNo);
  return res.status(201).json({
    student: mapStudent(created),
    message: 'Student added successfully.',
  });
}));

router.put('/students/:srNo', asyncHandler(async (req, res) => {
  const srNo = parseSrNo(req.params.srNo);
  if (!srNo) {
    return res.status(400).json({ error: 'Invalid serial number.' });
  }

  const existing = await findStudent(srNo);
  if (!existing) {
    return res.status(404).json({ error: 'Student not found.' });
  }

  const data = validateStudent(req.body);

  const duplicate = await db.query(
    'SELECT SR_NO FROM GPG_STUDENT_DATABASE WHERE ENROLLMENT_NO = ? AND SR_NO <> ?',
    [data.enrollment_no, srNo],
  );
  if (duplicate.rows.length > 0) {
    return res.status(409).json({
      error: 'Duplicate enrollment number.',
      errors: { enrollment_no: `Enrollment number ${data.enrollment_no} already exists.` },
    });
  }

  try {
    await db.query(
      `UPDATE GPG_STUDENT_DATABASE
          SET ENROLLMENT_NO = ?, NAME = ?, DIVISION = ?, BATCH = ?, UPDATED_AT = ?, UPDATED_BY = ?
        WHERE SR_NO = ?`,
      [data.enrollment_no, data.name, data.division, data.batch, timestamp(), actorOf(req), srNo],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return res.status(409).json({
        error: 'Duplicate enrollment number.',
        errors: { enrollment_no: `Enrollment number ${data.enrollment_no} already exists.` },
      });
    }
    throw error;
  }

  const updated = await findStudentFull(srNo);
  const changes = diffStudents(mapStudent(existing), mapStudent(updated));

  await activity.record('update', {
    srNo,
    enrollmentNo: String(updated.enrollment_no ?? updated.ENROLLMENT_NO),
    summary: `Updated SR No ${srNo}${changes.length ? ` - ${changes.join('; ')}` : ' - no field changes'}`,
    actor: actorOf(req),
  });

  return res.json({
    student: mapStudent(updated),
    message: 'Student updated successfully.',
  });
}));

router.delete('/students/:srNo', asyncHandler(async (req, res) => {
  const srNo = parseSrNo(req.params.srNo);
  if (!srNo) {
    return res.status(400).json({ error: 'Invalid serial number.' });
  }

  const existing = await findStudent(srNo);
  if (!existing) {
    return res.status(404).json({ error: 'Student not found.' });
  }

  await db.query('DELETE FROM GPG_STUDENT_DATABASE WHERE SR_NO = ?', [srNo]);

  await activity.record('delete', {
    srNo,
    enrollmentNo: String(existing.enrollment_no ?? existing.ENROLLMENT_NO),
    summary: `Deleted ${String(existing.name ?? existing.NAME)} from Division ${String(existing.division ?? existing.DIVISION)}`,
    actor: actorOf(req),
  });

  return res.json({
    deleted: true,
    sr_no: srNo,
    message: `${String(existing.name ?? existing.NAME)} removed from the database.`,
  });
}));

/* ------------------------------------------------------------------ */
/* Administrative activity log                                         */
/* ------------------------------------------------------------------ */

router.get('/activity', asyncHandler(async (req, res) => {
  const limit = Number.parseInt(req.query.limit, 10) || 12;
  const entries = await activity.recent(limit);
  res.json({ entries });
}));

/* ------------------------------------------------------------------ */
/* Reports, exports and backup                                         */
/* ------------------------------------------------------------------ */

function reportFilename(scope, value, extension) {
  const parts = ['gpg-student-report', scope];
  if (value) parts.push(value.toLowerCase());
  parts.push(new Date().toISOString().slice(0, 10));
  return `${parts.join('-')}.${extension}`;
}

async function logReport(req, description) {
  await activity.record('report', {
    summary: `Generated ${description}`,
    actor: actorOf(req),
  });
}

router.get('/reports/students', asyncHandler(async (req, res) => {
  const { key, filter, meta } = reports.resolveScope(req.query.scope, req.query.value);
  const sort = ['sr_no', 'name', 'enrollment_no'].includes(req.query.sort) ? req.query.sort : 'sr_no';
  const students = await reports.fetchStudents(key, filter, sort);

  const valueLabel = key === 'division' ? `Division ${filter}` : key === 'batch' ? `Batch ${filter}` : 'All divisions';
  const title = key === 'all' ? 'Complete Student List' : meta.label;

  await logReport(req, `${title} report (${students.length} records)`);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${reportFilename(key, filter, 'pdf')}"`);
  res.send(reports.buildPdf(students, meta, { title, subtitle: `${valueLabel} | ${meta.tableLabel}` }));
}));

router.get('/reports/csv', asyncHandler(async (req, res) => {
  const { key, filter } = reports.resolveScope(req.query.scope, req.query.value);
  const students = await reports.fetchStudents(key, filter, req.query.sort);

  await logReport(req, `CSV export (${key}${filter ? ` ${filter}` : ''}) - ${students.length} records`);

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${reportFilename(key, filter, 'csv')}"`);
  res.send(reports.buildCsv(students));
}));

router.get('/reports/excel', asyncHandler(async (req, res) => {
  const { key, filter } = reports.resolveScope(req.query.scope, req.query.value);
  const students = await reports.fetchStudents(key, filter, req.query.sort);

  await logReport(req, `Excel export (${key}${filter ? ` ${filter}` : ''}) - ${students.length} records`);

  res.setHeader('Content-Type', 'application/vnd.ms-excel');
  res.setHeader('Content-Disposition', `attachment; filename="${reportFilename(key, filter, 'xls')}"`);
  res.send(reports.buildExcel(students));
}));

router.get('/reports/summary', asyncHandler(async (req, res) => {
  const students = await reports.fetchStudents('all');
  const summary = await reports.summarise(students);
  res.json({
    ...summary,
    generated: new Date().toISOString(),
    meta: {
      institute: config.institute,
      department: config.department,
      semester: config.semester,
      academicYear: config.academicYear,
      term: config.term,
    },
  });
}));

router.get('/backup', asyncHandler(async (req, res) => {
  const dump = await reports.buildSqlDump();

  await activity.record('backup', {
    summary: `Downloaded SQL backup (${String(dump).split('\n').length - 8} statements)`,
    actor: actorOf(req),
  });

  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="gpg-student-backup-${new Date().toISOString().slice(0, 10)}.sql"`,
  );
  res.send(dump);
}));

/* ------------------------------------------------------------------ */
/* Student import (preview then commit)                                */
/* ------------------------------------------------------------------ */

router.post('/import/parse', asyncHandler(async (req, res) => {
  const content = typeof req.body?.content === 'string' ? req.body.content : '';
  if (!content.trim()) {
    return res.status(422).json({ error: 'The uploaded file is empty.' });
  }

  const parsed = await importer.parse(content);
  if (parsed.error) {
    return res.status(422).json({ error: parsed.error });
  }

  res.json({
    rows: parsed.rows,
    summary: parsed.summary,
    filename: typeof req.body?.filename === 'string' ? req.body.filename.slice(0, 120) : 'students.csv',
  });
}));

router.post('/import/commit', asyncHandler(async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rows.length === 0) {
    return res.status(422).json({ error: 'No records were approved for import.' });
  }
  if (rows.length > 1000) {
    return res.status(422).json({ error: 'A single import is limited to 1000 records.' });
  }

  const result = await importer.commit(rows, actorOf(req));

  await activity.record('import', {
    summary: `Imported ${result.insertedCount} student record(s) from CSV (${result.skipped} skipped)`,
    actor: actorOf(req),
  });

  res.json({
    inserted: result.insertedCount,
    skipped: result.skipped,
    students: result.inserted,
    message: result.insertedCount > 0
      ? `Imported ${result.insertedCount} student${result.insertedCount === 1 ? '' : 's'} successfully.`
      : 'No new records were imported. Every row was already in the database.',
  });
}));

/* ------------------------------------------------------------------ */
/* API fallbacks                                                       */
/* ------------------------------------------------------------------ */

router.use((req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

router.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
  if (error instanceof ValidationError) {
    return res.status(422).json({ error: 'Please correct the highlighted fields.', errors: error.errors });
  }
  if (error && error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON in request body.' });
  }
  console.error('[api]', error);
  return res.status(500).json({ error: 'Something went wrong on the server.' });
});

module.exports = router;
