'use strict';

const config = require('./config');

class ValidationError extends Error {
  constructor(errors) {
    super('Validation failed');
    this.name = 'ValidationError';
    this.status = 422;
    this.errors = errors;
  }
}

function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function validateStudent(input = {}) {
  const errors = {};

  const enrollmentNo = normalizeText(input.enrollment_no ?? input.enrollmentNo).toUpperCase();
  const name = normalizeText(input.name).toUpperCase();
  const division = normalizeText(input.division).toUpperCase();
  const batch = normalizeText(input.batch).toUpperCase();

  if (!enrollmentNo) {
    errors.enrollment_no = 'Enrollment number is required.';
  } else if (!config.enrollmentPattern.test(enrollmentNo)) {
    errors.enrollment_no = 'Enrollment number must be exactly 12 digits.';
  }

  if (!name) {
    errors.name = 'Student name is required.';
  } else if (name.length < 2) {
    errors.name = 'Student name is too short.';
  } else if (name.length > 120) {
    errors.name = 'Student name must be 120 characters or fewer.';
  } else if (!config.namePattern.test(name)) {
    errors.name = "Use letters, spaces and . ' - only.";
  }

  if (!division) {
    errors.division = 'Division is required.';
  } else if (!config.divisions.includes(division)) {
    errors.division = 'Division must be A, B or C.';
  }

  if (!batch) {
    errors.batch = 'Batch is required.';
  } else if (!config.batchPattern.test(batch)) {
    errors.batch = 'Batch must look like A1, B2 or C3.';
  } else if (division && batch.charAt(0) !== division) {
    errors.batch = `Batch ${batch} does not belong to Division ${division}.`;
  }

  if (Object.keys(errors).length > 0) {
    throw new ValidationError(errors);
  }

  return { enrollment_no: enrollmentNo, name, division, batch };
}

module.exports = { ValidationError, validateStudent, normalizeText };
