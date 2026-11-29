'use strict';

/**
 * Exports the seed dataset as Oracle SQL so the table can be recreated on an
 * Oracle instance with identical contents.
 *
 * Usage: node scripts/export-oracle.js
 * Writes: db/schema-oracle.sql, db/seed-oracle.sql
 */

const fs = require('node:fs');
const path = require('node:path');
const config = require('../src/config');

const root = path.join(__dirname, '..');
const seed = JSON.parse(fs.readFileSync(path.join(root, 'data', 'students.seed.json'), 'utf8'));

const escape = (value) => String(value).replace(/'/g, "''");

const schema = `-- =====================================================================
-- GPG Student Database - Oracle schema
-- ${config.institute}
-- ${config.department} | Semester ${config.semester} | ${config.academicYear} / ${config.term}
-- =====================================================================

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
`;

const lines = seed.records.map(([srNo, enrollmentNo, name, division, batch]) => (
  `INSERT INTO GPG_STUDENT_DATABASE (SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH) `
  + `VALUES (${srNo}, '${escape(enrollmentNo)}', '${escape(name)}', '${escape(division)}', '${escape(batch)}');`
));

const seedSql = `-- =====================================================================
-- GPG Student Database - Oracle seed data (complete register)
-- ${lines.length} records, SR_NO ${seed.records[0][0]} to ${seed.records[seed.records.length - 1][0]}
-- Run after schema-oracle.sql
-- =====================================================================

${lines.join('\n')}

COMMIT;
`;

fs.writeFileSync(path.join(root, 'db', 'schema-oracle.sql'), schema, 'utf8');
fs.writeFileSync(path.join(root, 'db', 'seed-oracle.sql'), seedSql, 'utf8');

console.log(`Wrote db/schema-oracle.sql and db/seed-oracle.sql (${lines.length} inserts)`);
