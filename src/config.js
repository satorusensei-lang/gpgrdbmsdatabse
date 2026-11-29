'use strict';

const DIVISIONS = ['A', 'B', 'C'];

module.exports = {
  institute: 'Government Polytechnic Gandhinagar',
  department: 'Computer Engineering',
  semester: 3,
  academicYear: '2026-27',
  term: 'Winter 2026',
  part: 2,
  tableName: 'GPG_STUDENT_DATABASE',
  divisions: DIVISIONS,
  enrollmentPattern: /^\d{12}$/,
  namePattern: /^[A-Z][A-Z .'-]*$/,
  batchPattern: /^[A-C][1-9]$/,
};
