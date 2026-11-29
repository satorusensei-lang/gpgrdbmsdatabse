'use strict';

/**
 * API smoke test. Adds one temporary record, exercises every endpoint and
 * removes it again, leaving the 157 real records untouched.
 *
 * Usage: node scripts/api-test.js  (server must be running)
 */

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const USERNAME = process.env.APP_USERNAME || 'admin';
const PASSWORD = process.env.APP_PASSWORD || 'gpg@2026';

let passed = 0;
let failed = 0;
let cookie = '';

function check(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function call(path, options = {}, settings = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (cookie && settings.auth !== false) headers.Cookie = cookie;

  const response = await fetch(`${BASE}${path}`, { ...options, headers });

  const setCookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean);
  if (setCookies.length > 0) {
    cookie = setCookies.map((value) => value.split(';')[0]).join('; ');
  }

  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: response.status, body };
}

async function main() {
  console.log(`\nAPI smoke test against ${BASE}\n`);

  const anonymous = await call('/api/students', {}, { auth: false });
  check('unauthenticated API request is rejected', anonymous.status === 401, String(anonymous.status));

  const anonymousPage = await fetch(`${BASE}/students.html`, { redirect: 'manual' });
  check(
    'unauthenticated page redirects to login',
    anonymousPage.status === 302 && String(anonymousPage.headers.get('location')).includes('/login.html'),
    String(anonymousPage.status),
  );

  const badLogin = await call('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: USERNAME, password: 'not-the-password' }),
  }, { auth: false });
  check('wrong password is rejected with 401', badLogin.status === 401, String(badLogin.status));
  check('login error message is safe', badLogin.body.error === 'Incorrect username or password.');

  const emptyLogin = await call('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: '', password: '' }),
  }, { auth: false });
  check('empty credentials rejected with 422', emptyLogin.status === 422, String(emptyLogin.status));
  check('login validates both fields', Boolean(emptyLogin.body.errors && emptyLogin.body.errors.username && emptyLogin.body.errors.password));

  const login = await call('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: USERNAME, password: PASSWORD, remember: false }),
  }, { auth: false });
  check('login succeeds', login.status === 200 && login.body.authenticated === true, JSON.stringify(login.body));
  check('login returns the administrator', login.body.user && login.body.user.username === USERNAME.toLowerCase());
  check('session cookie is set', Boolean(cookie));

  const session = await call('/api/auth/session');
  check('session endpoint reports authenticated', session.status === 200 && session.body.authenticated === true);

  const health = await call('/api/health');
  check('GET /api/health returns ok', health.status === 200 && health.body.status === 'ok');
  const baseline = health.body.total;
  check('health reports 157 records', baseline === 157, String(baseline));

  const stats = await call('/api/stats');
  check('GET /api/stats total = 157', stats.body.total === 157);
  check('Division A = 66', stats.body.divisions.find((d) => d.division === 'A').count === 66);
  check('Division B = 46', stats.body.divisions.find((d) => d.division === 'B').count === 46);
  check('Division C = 45', stats.body.divisions.find((d) => d.division === 'C').count === 45);
  check('7 batches present', stats.body.batchTotal === 7, String(stats.body.batchTotal));
  check('batch A1 = 22', stats.body.batches.find((b) => b.batch === 'A1').count === 22);
  check('batch B1 = 23', stats.body.batches.find((b) => b.batch === 'B1').count === 23);
  check('batch C1 = 23', stats.body.batches.find((b) => b.batch === 'C1').count === 23);
  check('batch C2 = 22', stats.body.batches.find((b) => b.batch === 'C2').count === 22);

  const all = await call('/api/students');
  check('GET /api/students returns 157 rows', all.body.students.length === 157);
  check('first row is SR_NO 1', all.body.students[0].sr_no === 1);
  check('first row enrollment matches', all.body.students[0].enrollment_no === '256230307001');

  const byName = await call('/api/students?q=AMARSELA');
  check('search by name', byName.body.students.length === 1 && byName.body.students[0].sr_no === 1);

  const byEnrollment = await call('/api/students?q=256230307107');
  check(
    'search by enrollment number',
    byEnrollment.body.students.length === 1 && byEnrollment.body.students[0].name === 'PANCHAL TAMANNA SHAILESHBHAI',
  );

  const panchal = await call('/api/students?q=panchal');
  check('search is case-insensitive', panchal.body.students.length === 4, String(panchal.body.students.length));

  const divisionA = await call('/api/students?division=A');
  check('filter by division A', divisionA.body.students.length === 66);

  const batchB1 = await call('/api/students?batch=B1');
  check('filter by batch B1', batchB1.body.students.length === 23);

  const sorted = await call('/api/students?sort=name&dir=desc');
  const names = sorted.body.students.map((s) => s.name);
  const sortedNames = [...names].sort((a, b) => b.localeCompare(a));
  check('sort by name descending', JSON.stringify(names) === JSON.stringify(sortedNames));

  const single = await call('/api/students/45');
  check('GET single student', single.status === 200 && single.body.student.name === 'KADDI SHIVA NAGRAJ');

  const missing = await call('/api/students/9999');
  check('missing student returns 404', missing.status === 404);

  const created = await call('/api/students', {
    method: 'POST',
    body: JSON.stringify({
      enrollment_no: '999999999999',
      name: 'TEST STUDENT CHECK',
      division: 'C',
      batch: 'C1',
    }),
  });
  check('POST creates a student', created.status === 201, JSON.stringify(created.body));
  const newSrNo = created.body.student && created.body.student.sr_no;
  check('new SR_NO follows the last record', newSrNo === baseline + 1, String(newSrNo));

  const duplicate = await call('/api/students', {
    method: 'POST',
    body: JSON.stringify({
      enrollment_no: '999999999999',
      name: 'ANOTHER STUDENT',
      division: 'C',
      batch: 'C1',
    }),
  });
  check('duplicate enrollment rejected with 409', duplicate.status === 409, String(duplicate.status));
  check('duplicate error targets the field', Boolean(duplicate.body.errors && duplicate.body.errors.enrollment_no));

  const invalid = await call('/api/students', {
    method: 'POST',
    body: JSON.stringify({ enrollment_no: '123', name: '', division: 'Z', batch: 'Q9' }),
  });
  check('invalid payload rejected with 422', invalid.status === 422, String(invalid.status));
  check(
    'all required fields reported',
    invalid.body.errors && ['enrollment_no', 'name', 'division', 'batch'].every((key) => key in invalid.body.errors),
    JSON.stringify(invalid.body.errors),
  );

  const updated = await call(`/api/students/${newSrNo}`, {
    method: 'PUT',
    body: JSON.stringify({
      enrollment_no: '999999999999',
      name: 'TEST STUDENT UPDATED',
      division: 'C',
      batch: 'C2',
    }),
  });
  check('PUT updates the student', updated.status === 200 && updated.body.student.name === 'TEST STUDENT UPDATED');

  const removed = await call(`/api/students/${newSrNo}`, { method: 'DELETE' });
  check('DELETE removes the student', removed.status === 200 && removed.body.deleted === true);

  const afterDelete = await call('/api/students');
  check('record count back to 157', afterDelete.body.total === baseline, String(afterDelete.body.total));

  const dashboard = await fetch(`${BASE}/`, { headers: { Cookie: cookie } });
  const dashboardHtml = await dashboard.text();
  check('dashboard page loads', dashboard.status === 200 && dashboardHtml.includes('data-page="dashboard"'));

  const studentsPage = await fetch(`${BASE}/students.html`, { headers: { Cookie: cookie } });
  const studentsHtml = await studentsPage.text();
  check('students page loads', studentsPage.status === 200 && studentsHtml.includes('studentTable'));

  const settingsPage = await fetch(`${BASE}/settings.html`, { headers: { Cookie: cookie } });
  const settingsHtml = await settingsPage.text();
  check('settings page loads', settingsPage.status === 200 && settingsHtml.includes('settingsForm'));

  const logout = await call('/api/auth/logout', { method: 'POST' });
  check('logout succeeds', logout.status === 200 && logout.body.authenticated === false);

  const afterLogout = await call('/api/auth/session');
  check('session is cleared after logout', afterLogout.body.authenticated === false);

  const blockedAfterLogout = await call('/api/students');
  check('API is blocked after logout', blockedAfterLogout.status === 401, String(blockedAfterLogout.status));

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error('Smoke test crashed:', error);
  process.exit(1);
});
