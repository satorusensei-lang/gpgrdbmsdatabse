'use strict';

/**
 * Administrative activity log (GPG_ACTIVITY_LOG).
 *
 * Records who changed what, and when, for auditable student management.
 * Never stores passwords or any credential material — only usernames.
 */

const db = require('./db');

const MAX_SUMMARY = 240;

function nowIso() {
  return new Date().toISOString();
}

function clip(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > MAX_SUMMARY ? `${value.slice(0, MAX_SUMMARY - 1)}…` : value;
}

const LABELS = {
  create: 'Student created',
  update: 'Student updated',
  delete: 'Student deleted',
  import: 'Students imported',
  login: 'Signed in',
  logout: 'Signed out',
  report: 'Report generated',
  backup: 'Backup downloaded',
};

/**
 * Appends one entry. Failures are logged but never break the calling action.
 */
async function record(action, details = {}) {
  const summary = clip(details.summary || LABELS[action] || action);
  const actor = clip(details.actor || 'system') || 'system';

  try {
    await db.query(
      `INSERT INTO GPG_ACTIVITY_LOG (ACTION, SR_NO, ENROLLMENT_NO, SUMMARY, ACTOR, CREATED_AT)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [action, details.srNo ?? null, details.enrollmentNo ?? null, summary, actor, nowIso()],
    );
  } catch (error) {
    console.error('[activity] could not record entry:', error.message);
  }
}

async function recent(limit = 12) {
  const size = Math.min(Math.max(Number(limit) || 12, 1), 100);
  const { rows } = await db.query(
    `SELECT ID, ACTION, SR_NO, ENROLLMENT_NO, SUMMARY, ACTOR, CREATED_AT
       FROM GPG_ACTIVITY_LOG
      ORDER BY ID DESC
      LIMIT ?`,
    [size],
  );

  return rows.map((row) => ({
    id: Number(row.id ?? row.ID),
    action: String(row.action ?? row.ACTION),
    sr_no: row.sr_no === null || row.sr_no === undefined ? null : Number(row.sr_no ?? row.SR_NO),
    enrollment_no: row.enrollment_no ? String(row.enrollment_no ?? row.ENROLLMENT_NO) : null,
    summary: String(row.summary ?? row.SUMMARY),
    actor: String(row.actor ?? row.ACTOR),
    created_at: String(row.created_at ?? row.CREATED_AT),
  }));
}

module.exports = { record, recent, LABELS };