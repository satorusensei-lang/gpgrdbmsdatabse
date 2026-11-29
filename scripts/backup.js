'use strict';

/**
 * Safe database backup for the GPG Student Database.
 *
 * Usage: node scripts/backup.js [label]
 *
 * Writes to data/backups/:
 *   gpg-<timestamp>[-label].sql   full INSERT dump of every student record
 *   gpg-<timestamp>[-label].db    file copy (SQLite only)
 *   manifest.json                 index of every backup taken
 *
 * Never modifies or deletes student records. Existing databases are untouched.
 */

const fs = require('node:fs');
const path = require('node:path');
const db = require('../src/db');
const config = require('../src/config');

const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');
const MANIFEST = path.join(BACKUP_DIR, 'manifest.json');

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace('T', '-').slice(0, 19);

const escape = (value) => String(value).replace(/'/g, "''");

async function main() {
  const label = (process.argv[2] || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
  const id = label ? `${stamp()}-${label}` : stamp();

  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  await db.init();
  const driver = db.getDriver();
  if (driver.kind === 'sqlite') {
    // Flush the write-ahead log so the copied file is self-contained.
    try { await db.query('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
  }
  const { rows } = await db.query(
    'SELECT SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH FROM GPG_STUDENT_DATABASE ORDER BY SR_NO',
  );

  const sqlFile = path.join(BACKUP_DIR, `gpg-${id}.sql`);
  const sql = [
    '-- =====================================================================',
    '-- GPG Student Database backup (student records)',
    `-- ${config.institute} - ${config.department}`,
    `-- Taken: ${new Date().toISOString()}`,
    `-- Records: ${rows.length}`,
    `-- Driver: ${driver.kind}`,
    '-- =====================================================================',
    '',
    ...rows.map((row) => `INSERT INTO GPG_STUDENT_DATABASE (SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH) `
      + `VALUES (${row.sr_no ?? row.SR_NO}, '${escape(row.enrollment_no ?? row.ENROLLMENT_NO)}', `
      + `'${escape(row.name ?? row.NAME)}', '${escape(row.division ?? row.DIVISION)}', '${escape(row.batch ?? row.BATCH)}') `
      + `ON CONFLICT DO NOTHING;`),
    '',
  ].join('\n');

  fs.writeFileSync(sqlFile, sql, 'utf8');

  let dbFile = null;
  if (driver.kind === 'sqlite' && process.env.SQLITE_FILE) {
    dbFile = path.join(BACKUP_DIR, `gpg-${id}.db`);
    fs.copyFileSync(path.resolve(process.env.SQLITE_FILE), dbFile);
  } else if (driver.kind === 'sqlite') {
    const source = path.join(__dirname, '..', 'data', 'gpg.db');
    dbFile = path.join(BACKUP_DIR, `gpg-${id}.db`);
    fs.copyFileSync(source, dbFile);
  }

  const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : { backups: [] };
  manifest.backups.unshift({
    id,
    taken: new Date().toISOString(),
    records: rows.length,
    driver: driver.kind,
    sql: path.basename(sqlFile),
    db: dbFile ? path.basename(dbFile) : null,
  });
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(`[backup] ${rows.length} records -> ${path.relative(process.cwd(), sqlFile)}`);
  if (dbFile) console.log(`[backup] database copy -> ${path.relative(process.cwd(), dbFile)}`);
  console.log(`[backup] manifest -> ${path.relative(process.cwd(), MANIFEST)}`);

  await db.close();
}

main().catch(async (error) => {
  console.error('[backup] failed:', error.message);
  await db.close();
  process.exit(1);
});