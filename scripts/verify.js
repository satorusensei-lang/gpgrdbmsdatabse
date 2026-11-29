'use strict';

/**
 * Database verification report.
 *
 * Compares GPG_STUDENT_DATABASE against data/students.seed.json field by field
 * and prints the record count, division split and batch split.
 *
 * Usage: npm run db:verify
 */

const db = require('../src/db');

function pad(value, width) {
  return String(value).padEnd(width, ' ');
}

function normalize(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

async function main() {
  await db.init();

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

  console.log('');
  console.log('='.repeat(96));
  console.log('GPG_STUDENT_DATABASE - VERIFICATION REPORT');
  console.log('='.repeat(96));
  console.log(`Driver            : ${db.getDriver().kind}`);
  console.log(`Records in table  : ${students.length}`);
  console.log(`Seed file rows    : ${seed.length}`);
  console.log('');

  console.log('RECORDS');
  console.log('-'.repeat(96));
  console.log(`${pad('SR', 4)}${pad('ENROLLMENT', 15)}${pad('DIV', 6)}${pad('BATCH', 8)}NAME`);
  for (const student of students) {
    console.log(
      `${pad(student.sr_no, 4)}${pad(student.enrollment_no, 15)}${pad(student.division, 6)}${pad(student.batch, 8)}${student.name}`,
    );
  }
  console.log('');

  const byDivision = students.reduce((acc, student) => {
    acc[student.division] = (acc[student.division] || 0) + 1;
    return acc;
  }, {});
  const byBatch = students.reduce((acc, student) => {
    acc[student.batch] = (acc[student.batch] || 0) + 1;
    return acc;
  }, {});

  console.log('DIVISION SPLIT');
  console.log('-'.repeat(96));
  for (const [division, count] of Object.entries(byDivision).sort()) {
    console.log(`Division ${division}${' '.repeat(8)}: ${count}`);
  }
  console.log('');

  console.log('BATCH SPLIT');
  console.log('-'.repeat(96));
  for (const [batch, count] of Object.entries(byBatch).sort()) {
    console.log(`Batch ${batch}${' '.repeat(11)}: ${count}`);
  }
  console.log('');

  const problems = [];

  const duplicateResult = await db.query(
    `SELECT ENROLLMENT_NO, COUNT(*) AS total
       FROM GPG_STUDENT_DATABASE
      GROUP BY ENROLLMENT_NO
     HAVING COUNT(*) > 1`,
  );
  if (duplicateResult.rows.length > 0) {
    problems.push(`Duplicate enrollment numbers found: ${duplicateResult.rows.length}`);
  }

  const bySrNo = new Map(students.map((student) => [student.sr_no, student]));
  for (const expected of seed) {
    const actual = bySrNo.get(expected.sr_no);
    if (!actual) {
      problems.push(`Missing SR_NO ${expected.sr_no} (${expected.enrollment_no})`);
      continue;
    }
    for (const field of ['enrollment_no', 'name', 'division', 'batch']) {
      if (actual[field] !== expected[field]) {
        problems.push(`SR_NO ${expected.sr_no}: ${field} expected "${expected[field]}" but found "${actual[field]}"`);
      }
    }
  }

  const seedSrNos = new Set(seed.map((record) => record.sr_no));
  for (const student of students) {
    if (!seedSrNos.has(student.sr_no)) {
      problems.push(`Unexpected extra row SR_NO ${student.sr_no} (${student.enrollment_no})`);
    }
  }

  console.log('CHECKS');
  console.log('-'.repeat(96));
  console.log(`Unique enrollment numbers : ${duplicateResult.rows.length === 0 ? 'PASS' : 'FAIL'}`);
  console.log(`Records match seed        : ${problems.length === 0 ? 'PASS' : 'FAIL'}`);
  if (problems.length > 0) {
    console.log('');
    for (const problem of problems) {
      console.log(`  ! ${problem}`);
    }
  }
  console.log('');
  console.log(`TOTAL RECORDS IN DATABASE : ${students.length}`);
  console.log('='.repeat(96));
  console.log('');

  if (problems.length > 0) {
    process.exitCode = 1;
  }
}

main()
  .then(async () => {
    await db.close();
  })
  .catch(async (error) => {
    console.error('[verify] failed:', error);
    await db.close();
    process.exit(1);
  });
