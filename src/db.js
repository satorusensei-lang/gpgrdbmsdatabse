'use strict';

/**
 * Database layer for GPG_STUDENT_DATABASE.
 *
 * Driver selection:
 *   - PostgreSQL  -> when DATABASE_URL is set (Replit PostgreSQL / any hosted PG)
 *   - SQLite      -> otherwise (local development, zero configuration)
 *
 * All application SQL uses `?` placeholders and plain, portable DDL so the
 * schema can be moved to Oracle with minimal changes (see db/schema-oracle.sql).
 */

const fs = require('node:fs');
const path = require('node:path');

const SEED_FILE = path.join(__dirname, '..', 'data', 'students.seed.json');

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS GPG_STUDENT_DATABASE (
  SR_NO         INTEGER      NOT NULL,
  ENROLLMENT_NO VARCHAR(12)  NOT NULL,
  NAME          VARCHAR(120) NOT NULL,
  DIVISION      CHAR(1)      NOT NULL,
  BATCH         VARCHAR(4)   NOT NULL,
  CONSTRAINT PK_GPG_STUDENT_DATABASE PRIMARY KEY (SR_NO),
  CONSTRAINT UQ_GPG_ENROLLMENT_NO UNIQUE (ENROLLMENT_NO)
)`;

const CREATE_INDEX_SQL = [
  'CREATE INDEX IF NOT EXISTS IDX_GPG_STUDENT_DIVISION ON GPG_STUDENT_DATABASE (DIVISION)',
  'CREATE INDEX IF NOT EXISTS IDX_GPG_STUDENT_BATCH ON GPG_STUDENT_DATABASE (BATCH)',
  'CREATE INDEX IF NOT EXISTS IDX_GPG_STUDENT_NAME ON GPG_STUDENT_DATABASE (NAME)',
  'CREATE INDEX IF NOT EXISTS IDX_GPG_STUDENT_ENROLLMENT ON GPG_STUDENT_DATABASE (ENROLLMENT_NO)',
];

/* ------------------------------------------------------------------ */
/* Migration: record timestamps + activity log                          */
/*                                                                    */
/* Additive only. Existing rows keep CREATED_AT / UPDATED_AT NULL so  */
/* the interface can distinguish "genuinely recorded" from unknown.    */
/* ------------------------------------------------------------------ */

const ACTIVITY_TABLE_SQL = {
  sqlite: `
CREATE TABLE IF NOT EXISTS GPG_ACTIVITY_LOG (
  ID             INTEGER      NOT NULL,
  ACTION         VARCHAR(32)  NOT NULL,
  SR_NO          INTEGER,
  ENROLLMENT_NO  VARCHAR(12),
  SUMMARY        VARCHAR(255) NOT NULL,
  ACTOR          VARCHAR(64)  NOT NULL,
  CREATED_AT     VARCHAR(32)  NOT NULL,
  CONSTRAINT PK_GPG_ACTIVITY_LOG PRIMARY KEY (ID)
)`,
  postgres: `
CREATE TABLE IF NOT EXISTS GPG_ACTIVITY_LOG (
  ID             BIGINT GENERATED ALWAYS AS IDENTITY,
  ACTION         VARCHAR(32)  NOT NULL,
  SR_NO          INTEGER,
  ENROLLMENT_NO  VARCHAR(12),
  SUMMARY        VARCHAR(255) NOT NULL,
  ACTOR          VARCHAR(64)  NOT NULL,
  CREATED_AT     VARCHAR(32)  NOT NULL,
  CONSTRAINT PK_GPG_ACTIVITY_LOG PRIMARY KEY (ID)
)`,
};

const ACTIVITY_INDEX_SQL = [
  'CREATE INDEX IF NOT EXISTS IDX_GPG_ACTIVITY_CREATED ON GPG_ACTIVITY_LOG (CREATED_AT)',
  'CREATE INDEX IF NOT EXISTS IDX_GPG_ACTIVITY_SR ON GPG_ACTIVITY_LOG (SR_NO)',
];

const TIMESTAMP_COLUMNS = [
  { column: 'CREATED_AT', ddl: 'ALTER TABLE GPG_STUDENT_DATABASE ADD COLUMN CREATED_AT VARCHAR(40)' },
  { column: 'UPDATED_AT', ddl: 'ALTER TABLE GPG_STUDENT_DATABASE ADD COLUMN UPDATED_AT VARCHAR(40)' },
  { column: 'UPDATED_BY', ddl: 'ALTER TABLE GPG_STUDENT_DATABASE ADD COLUMN UPDATED_BY VARCHAR(64)' },
];

async function tableColumns(db, table) {
  if (db.kind === 'postgres') {
    const { rows } = await db.query(
      `SELECT column_name AS name FROM information_schema.columns
       WHERE table_schema = current_schema() AND UPPER(table_name) = UPPER(?)`,
      [table],
    );
    return new Set(rows.map((row) => String(row.name).toUpperCase()));
  }
  const { rows } = await db.query(`SELECT name FROM pragma_table_info(?)`, [table]);
  return new Set(rows.map((row) => String(row.name ?? row.NAME).toUpperCase()));
}

async function migrate(db) {
  await db.exec(ACTIVITY_TABLE_SQL[db.kind] || ACTIVITY_TABLE_SQL.sqlite);
  for (const statement of ACTIVITY_INDEX_SQL) {
    await db.exec(statement);
  }

  const columns = await tableColumns(db, 'GPG_STUDENT_DATABASE');
  for (const item of TIMESTAMP_COLUMNS) {
    if (columns.has(item.column)) continue;
    try {
      await db.exec(item.ddl);
      console.log(`[db] added column GPG_STUDENT_DATABASE.${item.column}`);
    } catch (error) {
      const message = String(error.message || '');
      if (/duplicate column|already exists/i.test(message)) continue;
      throw error;
    }
  }
}

const INSERT_SQL = `
INSERT INTO GPG_STUDENT_DATABASE (SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT DO NOTHING`;

/* ------------------------------------------------------------------ */
/* SQLite driver (node:sqlite, built into Node 22+)                    */
/* ------------------------------------------------------------------ */

function createSqliteDriver() {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require('node:sqlite'));
  } catch {
    throw new Error(
      'The built-in SQLite driver needs Node.js 22.5 or newer. '
      + 'Upgrade Node, or set DATABASE_URL to use PostgreSQL.',
    );
  }

  const file = process.env.SQLITE_FILE
    ? path.resolve(process.env.SQLITE_FILE)
    : path.join(__dirname, '..', 'data', 'gpg.db');

  fs.mkdirSync(path.dirname(file), { recursive: true });

  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');

  const isRead = (sql) => /^\s*(select|with|pragma)\b/i.test(sql);

  const runQuery = async (sql, params = []) => {
    const statement = db.prepare(sql);
    if (isRead(sql)) {
      return { rows: statement.all(...params), rowCount: 0 };
    }
    const info = statement.run(...params);
    return {
      rows: [],
      rowCount: Number(info.changes || 0),
      lastInsertRowid: Number(info.lastInsertRowid || 0),
    };
  };

  return {
    kind: 'sqlite',
    label: `SQLite (${path.relative(path.join(__dirname, '..'), file)})`,
    query: runQuery,
    async exec(sql) {
      db.exec(sql);
    },
    async transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(runQuery);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* ignore rollback failure */ }
        throw error;
      }
    },
    async close() {
      db.close();
    },
  };
}

/* ------------------------------------------------------------------ */
/* PostgreSQL driver                                                   */
/* ------------------------------------------------------------------ */

function toPgPlaceholders(sql) {
  let index = 0;
  let inString = false;
  let out = '';

  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    if (char === "'") {
      // Handle escaped quotes ('') inside string literals.
      if (inString && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inString = !inString;
      out += char;
      continue;
    }
    if (char === '?' && !inString) {
      index += 1;
      out += `$${index}`;
      continue;
    }
    out += char;
  }
  return out;
}

function createPostgresPool(connectionString) {
  const { Pool } = require('pg');
  const isLocal = /@(localhost|127\.0\.0\.1)/.test(connectionString);

  return new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 5),
    // Hosted platforms close idle outbound connections (Netlify: 60 s), so
    // release idle clients well before that to avoid handing out dead sockets.
    idleTimeoutMillis: 30000,
    ssl: isLocal || process.env.PGSSL === 'disable'
      ? false
      : { rejectUnauthorized: false },
  });
}

/**
 * Returns the Netlify Database pool when the app runs on Netlify (or under
 * `netlify dev`), otherwise null.
 */
function netlifyDatabasePool() {
  let netlifyDb;
  try {
    netlifyDb = require('@netlify/database');
  } catch {
    return null;
  }
  try {
    return netlifyDb.getDatabase().pool;
  } catch {
    return null;
  }
}

function createPostgresDriver(pool, label = 'PostgreSQL') {

  pool.on('error', (error) => {
    console.error('[db] unexpected PostgreSQL pool error:', error.message);
  });

  return {
    kind: 'postgres',
    label,
    async query(sql, params = []) {
      const result = await pool.query(toPgPlaceholders(sql), params);
      return { rows: result.rows, rowCount: result.rowCount || 0 };
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async transaction(fn) {
      const client = await pool.connect();
      const run = async (sql, params = []) => {
        const result = await client.query(toPgPlaceholders(sql), params);
        return { rows: result.rows, rowCount: result.rowCount || 0 };
      };
      try {
        await client.query('BEGIN');
        const result = await fn(run);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

let driver = null;

function getDriver() {
  if (!driver) {
    if (process.env.DATABASE_URL) {
      driver = createPostgresDriver(createPostgresPool(process.env.DATABASE_URL));
    } else {
      const pool = netlifyDatabasePool();
      driver = pool
        ? createPostgresDriver(pool, 'Netlify Database (PostgreSQL)')
        : createSqliteDriver();
    }
  }
  return driver;
}

function readSeedRecords() {
  if (!fs.existsSync(SEED_FILE)) {
    console.warn(
      `[db] seed file not found (${path.relative(path.join(__dirname, '..'), SEED_FILE)}); `
      + 'starting with an empty table. Add records via the Import page or restore the seed file.',
    );
    return [];
  }
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  return Array.isArray(seed.records) ? seed.records : [];
}

async function countStudents() {
  const { rows } = await query('SELECT COUNT(*) AS total FROM GPG_STUDENT_DATABASE');
  return Number(rows[0].total || 0);
}

/**
 * Creates the table/indexes, applies additive migrations and loads the seed
 * records when the table is empty. Safe to call on every boot.
 */
async function init() {
  const db = getDriver();
  await db.exec(CREATE_TABLE_SQL);
  for (const statement of CREATE_INDEX_SQL) {
    await db.exec(statement);
  }
  await migrate(db);

  const existing = await countStudents();
  let inserted = 0;

  const records = existing === 0 ? readSeedRecords() : [];
  if (records.length > 0) {
    await db.transaction(async (run) => {
      for (const record of records) {
        await run(INSERT_SQL, record);
      }
    });
    inserted = records.length;
    console.log(`[db] seeded ${inserted} student records into GPG_STUDENT_DATABASE`);
  }

  const total = await countStudents();
  console.log(`[db] connected via ${db.label} - ${total} record(s) in GPG_STUDENT_DATABASE`);
  return { driver: db.kind, inserted, total };
}

async function query(sql, params = []) {
  return getDriver().query(sql, params);
}

async function transaction(fn) {
  return getDriver().transaction(fn);
}

async function close() {
  if (driver) {
    await driver.close();
    driver = null;
  }
}

module.exports = {
  CREATE_TABLE_SQL,
  INSERT_SQL,
  getDriver,
  init,
  query,
  transaction,
  countStudents,
  readSeedRecords,
  tableColumns,
  close,
};
