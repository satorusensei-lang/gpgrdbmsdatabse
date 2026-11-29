'use strict';

/**
 * Builds the final, self-contained SQL files from data/students.seed.json:
 *
 *   db/gpg_student_database.sql         PostgreSQL / SQLite (complete, 157 rows)
 *   db/gpg_student_database_oracle.sql  Oracle (complete, 157 rows)
 *
 * Usage: npm run db:export-sql
 */

const fs = require('node:fs');
const path = require('node:path');
const config = require('../src/config');

const root = path.join(__dirname, '..');
const seed = JSON.parse(fs.readFileSync(path.join(root, 'data', 'students.seed.json'), 'utf8'));
const records = seed.records;
const first = records[0][0];
const last = records[records.length - 1][0];

const escape = (value) => String(value).replace(/'/g, "''");

const header = (dialect) => `-- =====================================================================
-- GPG Student Database - complete ${dialect} script
-- ${config.institute}
-- ${config.department} | Semester ${config.semester} | ${config.academicYear} / ${config.term}
--
-- Table : GPG_STUDENT_DATABASE
-- Rows  : ${records.length} (SR_NO ${first} to ${last})
-- =====================================================================
`;

const insertLines = records.map(([srNo, enrollmentNo, name, division, batch]) => (
  `INSERT INTO GPG_STUDENT_DATABASE (SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH) `
  + `VALUES (${srNo}, '${escape(enrollmentNo)}', '${escape(name)}', '${escape(division)}', '${escape(batch)}');`
));

/* ---------------------------------------------------------------- */
/* PostgreSQL / SQLite                                              */
/* ---------------------------------------------------------------- */

const portable = `${header('PostgreSQL / SQLite')}
BEGIN;

CREATE TABLE IF NOT EXISTS GPG_STUDENT_DATABASE (
  SR_NO         INTEGER      NOT NULL,
  ENROLLMENT_NO VARCHAR(12)  NOT NULL,
  NAME          VARCHAR(120) NOT NULL,
  DIVISION      CHAR(1)      NOT NULL,
  BATCH         VARCHAR(4)   NOT NULL,
  CONSTRAINT PK_GPG_STUDENT_DATABASE PRIMARY KEY (SR_NO),
  CONSTRAINT UQ_GPG_ENROLLMENT_NO UNIQUE (ENROLLMENT_NO)
);

CREATE INDEX IF NOT EXISTS IDX_GPG_STUDENT_DIVISION
  ON GPG_STUDENT_DATABASE (DIVISION);

CREATE INDEX IF NOT EXISTS IDX_GPG_STUDENT_BATCH
  ON GPG_STUDENT_DATABASE (BATCH);

-- ---------------------------------------------------------------------
-- Records (${records.length})
-- ---------------------------------------------------------------------

${insertLines.join('\n')}

COMMIT;

-- Verification
SELECT COUNT(*) AS total_students FROM GPG_STUDENT_DATABASE;
SELECT DIVISION, COUNT(*) AS total FROM GPG_STUDENT_DATABASE GROUP BY DIVISION ORDER BY DIVISION;
SELECT BATCH, COUNT(*) AS total FROM GPG_STUDENT_DATABASE GROUP BY BATCH ORDER BY BATCH;
`;

/* ---------------------------------------------------------------- */
/* Oracle                                                           */
/* ---------------------------------------------------------------- */

const oracle = `${header('Oracle')}
CREATE TABLE GPG_STUDENT_DATABASE (
  SR_NO         NUMBER(5)     NOT NULL,
  ENROLLMENT_NO VARCHAR2(12)  NOT NULL,
  NAME          VARCHAR2(120) NOT NULL,
  DIVISION      CHAR(1)       NOT NULL,
  BATCH         VARCHAR2(4)   NOT NULL,
  CONSTRAINT PK_GPG_STUDENT_DATABASE PRIMARY KEY (SR_NO),
  CONSTRAINT UQ_GPG_ENROLLMENT_NO UNIQUE (ENROLLMENT_NO),
  CONSTRAINT CK_GPG_DIVISION CHECK (DIVISION IN ('A', 'B', 'C')),
  CONSTRAINT CK_GPG_BATCH CHECK (REGEXP_LIKE(BATCH, '^[A-C][1-9]$'))
);

CREATE INDEX IDX_GPG_STUDENT_DIVISION ON GPG_STUDENT_DATABASE (DIVISION);
CREATE INDEX IDX_GPG_STUDENT_BATCH ON GPG_STUDENT_DATABASE (BATCH);

-- ---------------------------------------------------------------------
-- Records (${records.length})
-- ---------------------------------------------------------------------

${insertLines.join('\n')}

COMMIT;

-- Verification
SELECT COUNT(*) AS total_students FROM GPG_STUDENT_DATABASE;
SELECT DIVISION, COUNT(*) AS total FROM GPG_STUDENT_DATABASE GROUP BY DIVISION ORDER BY DIVISION;
SELECT BATCH, COUNT(*) AS total FROM GPG_STUDENT_DATABASE GROUP BY BATCH ORDER BY BATCH;
`;

fs.writeFileSync(path.join(root, 'db', 'gpg_student_database.sql'), portable, 'utf8');
fs.writeFileSync(path.join(root, 'db', 'gpg_student_database_oracle.sql'), oracle, 'utf8');

console.log(`Wrote db/gpg_student_database.sql (${records.length} rows)`);
console.log(`Wrote db/gpg_student_database_oracle.sql (${records.length} rows)`);
