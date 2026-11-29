'use strict';

/**
 * Final Part 2 verification.
 *
 * Runs the required checks directly against GPG_STUDENT_DATABASE and confirms
 * that the table matches data/students.seed.json record for record.
 *
 * Usage: node scripts/final-verify.js
 */

const db = require('../src/db');

const EXPECTED = {
  total: 157,
  divisions: { A: 66, B: 46, C: 45 },
  batches: { A1: 22, A2: 22, A3: 22, B1: 23, B2: 23, C1: 23, C2: 22 },
};

let failures = 0;

function check(label, actual, expected) {
  const pass = Number(actual) === Number(expected);
  if (!pass) failures += 1;
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${label.padEnd(28)} expected ${String(expected).padStart(3)}   found ${String(actual).padStart(3)}`);
}

const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

async function main() {
  await db.init();

  console.log('\nGPG_STUDENT_DATABASE - FINAL VERIFICATION (SQL)\n');

  const totalResult = await db.query('SELECT COUNT(*) AS total FROM GPG_STUDENT_DATABASE');
  const total = Number(totalResult.rows[0].total || 0);

  const divisionResult = await db.query(
    `SELECT DIVISION, COUNT(*) AS total
       FROM GPG_STUDENT_DATABASE
      GROUP BY DIVISION
      ORDER BY DIVISION`,
  );
  const divisionCounts = Object.fromEntries(
    divisionResult.rows.map((row) => [normalize(row.division ?? row.DIVISION), Number(row.total ?? row.TOTAL)]),
  );

  const batchResult = await db.query(
    `SELECT BATCH, COUNT(*) AS total
       FROM GPG_STUDENT_DATABASE
      GROUP BY BATCH
      ORDER BY BATCH`,
  );
  const batchCounts = Object.fromEntries(
    batchResult.rows.map((row) => [normalize(row.batch ?? row.BATCH), Number(row.total ?? row.TOTAL)]),
  );

  check('Total students', total, EXPECTED.total);
  check('Division A', divisionCounts.A || 0, EXPECTED.divisions.A);
  check('Division B', divisionCounts.B || 0, EXPECTED.divisions.B);
  check('Division C', divisionCounts.C || 0, EXPECTED.divisions.C);
  check('Batch A1', batchCounts.A1 || 0, EXPECTED.batches.A1);
  check('Batch A2', batchCounts.A2 || 0, EXPECTED.batches.A2);
  check('Batch A3', batchCounts.A3 || 0, EXPECTED.batches.A3);
  check('Batch B1', batchCounts.B1 || 0, EXPECTED.batches.B1);
  check('Batch B2', batchCounts.B2 || 0, EXPECTED.batches.B2);
  check('Batch C1', batchCounts.C1 || 0, EXPECTED.batches.C1);
  check('Batch C2', batchCounts.C2 || 0, EXPECTED.batches.C2);

  const duplicates = await db.query(
    `SELECT ENROLLMENT_NO, COUNT(*) AS total
       FROM GPG_STUDENT_DATABASE
      GROUP BY ENROLLMENT_NO
     HAVING COUNT(*) > 1`,
  );
  console.log(`  ${duplicates.rows.length === 0 ? 'PASS' : 'FAIL'}  Unique enrollment numbers   ${duplicates.rows.length === 0 ? 'no duplicates' : `${duplicates.rows.length} duplicate(s)`}`);
  if (duplicates.rows.length > 0) failures += 1;

  const { rows } = await db.query(
    `SELECT SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH
       FROM GPG_STUDENT_DATABASE
      ORDER BY SR_NO`,
  );
  const students = rows.map((row) => ({
    sr_no: Number(row.sr_no ?? row.SR_NO),
    enrollment_no: normalize(row.enrollment_no ?? row.ENROLLMENT_NO),
    name: normalize(row.name ?? row.NAME),
    division: normalize(row.division ?? row.DIVISION),
    batch: normalize(row.batch ?? row.BATCH),
  }));

  const seed = db.readSeedRecords().map((record) => ({
    sr_no: record[0],
    enrollment_no: record[1],
    name: record[2],
    division: record[3],
    batch: record[4],
  }));

  const problems = [];
  const bySrNo = new Map(students.map((student) => [student.sr_no, student]));

  for (const expected of seed) {
    const actual = bySrNo.get(expected.sr_no);
    if (!actual) {
      problems.push(`Missing SR_NO ${expected.sr_no}`);
      continue;
    }
    for (const field of ['enrollment_no', 'name', 'division', 'batch']) {
      if (actual[field] !== expected[field]) {
        problems.push(`SR_NO ${expected.sr_no} ${field}: expected "${expected[field]}", found "${actual[field]}"`);
      }
    }
  }

  const seedSrNos = new Set(seed.map((record) => record.sr_no));
  for (const student of students) {
    if (!seedSrNos.has(student.sr_no)) {
      problems.push(`Unexpected row SR_NO ${student.sr_no}`);
    }
  }

  const match = problems.length === 0 && students.length === seed.length;
  console.log(`  ${match ? 'PASS' : 'FAIL'}  Seed match                  ${students.length} rows compared, ${problems.length} difference(s)`);
  if (!match) failures += 1;

  for (const problem of problems.slice(0, 20)) {
    console.log(`        ! ${problem}`);
  }

  console.log('');
  console.log(`  RESULT: ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
  console.log(`  TOTAL RECORDS IN DATABASE: ${total}`);
  console.log('');

  if (failures > 0) process.exitCode = 1;
}

main()
  .then(async () => { await db.close(); })
  .catch(async (error) => {
    console.error('[final-verify] failed:', error);
    await db.close();
    process.exit(1);
  });
