'use strict';

/**
 * Idempotent seed script.
 *
 * Inserts every record from data/students.seed.json that is not already in
 * GPG_STUDENT_DATABASE (matched on SR_NO). Safe to run repeatedly, so new
 * records can be appended to the seed file and seeded in one step.
 *
 * Usage: npm run db:seed
 */

const db = require('../src/db');

async function main() {
  await db.init();

  const before = await db.countStudents();
  const records = db.readSeedRecords();
  let inserted = 0;

  await db.transaction(async (run) => {
    for (const record of records) {
      const result = await run(db.INSERT_SQL, record);
      inserted += result.rowCount;
    }
  });

  const after = await db.countStudents();

  console.log('');
  console.log(`Seed file records : ${records.length}`);
  console.log(`Before            : ${before}`);
  console.log(`Inserted          : ${inserted}`);
  console.log(`After             : ${after}`);
  console.log('');
}

main()
  .then(async () => {
    await db.close();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error('[seed] failed:', error);
    await db.close();
    process.exit(1);
  });
