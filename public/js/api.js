const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

function redirectToLogin() {
  if (window.location.pathname === '/login.html') return;
  const next = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  window.location.replace(`/login.html?next=${encodeURIComponent(next)}`);
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: { ...JSON_HEADERS, ...(options.headers || {}) },
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const error = new Error((data && data.error) || `Request failed (${response.status})`);
    error.status = response.status;
    error.errors = (data && data.errors) || null;
    error.code = (data && data.code) || null;

    if (response.status === 401 && !path.startsWith('/api/auth/')) {
      redirectToLogin();
    }

    throw error;
  }

  return data;
}

function toQuery(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, value);
    }
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

export const api = {
  session: () => request('/api/auth/session'),

  login: (username, password, remember = false) => request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password, remember }),
  }),

  logout: () => request('/api/auth/logout', { method: 'POST' }),

  health: () => request('/api/health'),

  stats: () => request('/api/stats'),

  options: () => request('/api/options'),

  activity: (limit = 12) => request(`/api/activity?limit=${encodeURIComponent(limit)}`),

  importParse: (content, filename) => request('/api/import/parse', {
    method: 'POST',
    body: JSON.stringify({ content, filename }),
  }),

  importCommit: (rows) => request('/api/import/commit', {
    method: 'POST',
    body: JSON.stringify({ rows }),
  }),

  reportsSummary: () => request('/api/reports/summary'),

  students: (params = {}) => request(`/api/students${toQuery(params)}`),

  student: (srNo) => request(`/api/students/${encodeURIComponent(srNo)}`),

  create: (student) => request('/api/students', {
    method: 'POST',
    body: JSON.stringify(student),
  }),

  update: (srNo, student) => request(`/api/students/${encodeURIComponent(srNo)}`, {
    method: 'PUT',
    body: JSON.stringify(student),
  }),

  remove: (srNo) => request(`/api/students/${encodeURIComponent(srNo)}`, {
    method: 'DELETE',
  }),
};
