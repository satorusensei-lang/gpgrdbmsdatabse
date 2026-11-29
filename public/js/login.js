/**
 * Administrator sign-in. Uses the session endpoints provided by the server
 * (cookie based, HMAC signed) — no fake or client-only authentication.
 */

import { api } from './api.js';
import { icons } from './icons.js';
import { setButtonLoading, safeNextPath, toast } from './ui.js';

const next = safeNextPath(new URLSearchParams(window.location.search).get('next'), '/');

const form = document.getElementById('loginForm');
const username = document.getElementById('usernameInput');
const password = document.getElementById('passwordInput');
const remember = document.getElementById('rememberInput');
const submit = document.getElementById('loginButton');
const errorBox = document.getElementById('loginError');
const errorText = document.getElementById('loginErrorText');
const toggle = document.getElementById('passwordToggle');
const toggleIcon = document.getElementById('passwordToggleIcon');

function clearErrors() {
  errorBox.hidden = true;
  errorText.textContent = '';
  form.querySelectorAll('.field-error').forEach((node) => { node.textContent = ''; });
  form.querySelectorAll('[aria-invalid]').forEach((node) => node.removeAttribute('aria-invalid'));
}

function showError(message, fieldErrors = {}, fallback = null) {
  errorText.textContent = message;
  errorBox.hidden = false;

  for (const [field, text] of Object.entries(fieldErrors)) {
    const node = form.querySelector(`[data-error-for="${field}"]`);
    if (node) node.textContent = text;
    const input = form.querySelector(`[name="${field}"]`);
    if (input) input.setAttribute('aria-invalid', 'true');
  }

  if (fallback) fallback.focus();
}

function validate() {
  const errors = {};
  if (!username.value.trim()) errors.username = 'Username is required.';
  if (!password.value) errors.password = 'Password is required.';
  if (!username.value.trim()) return { errors, focus: username };
  if (!password.value) return { errors, focus: password };
  return { errors, focus: null };
}

/* Password visibility */
toggle.addEventListener('click', () => {
  const visible = password.type === 'text';
  password.type = visible ? 'password' : 'text';
  toggleIcon.innerHTML = icons[visible ? 'eye' : 'eyeOff'];
  toggle.setAttribute('aria-pressed', String(!visible));
  toggle.setAttribute('aria-label', visible ? 'Show password' : 'Hide password');
  password.focus();
});

[username, password].forEach((input) => {
  input.addEventListener('input', () => {
    input.removeAttribute('aria-invalid');
    form.querySelector(`[data-error-for="${input.name}"]`).textContent = '';
  });
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearErrors();

  const { errors, focus } = validate();
  if (Object.keys(errors).length > 0) {
    showError('Enter your username and password to continue.', errors, focus);
    return;
  }

  setButtonLoading(submit, true, 'Signing in…');

  try {
    await api.login(username.value.trim(), password.value, remember.checked);
    window.location.replace(next);
  } catch (error) {
    console.error('[login]', error);
    setButtonLoading(submit, false);

    if (error.status === 429) {
      showError(error.message || 'Too many attempts. Please wait a few minutes.', {}, null);
    } else if (error.errors) {
      showError(error.message || 'Please correct the highlighted fields.', error.errors, null);
    } else {
      showError(error.message || 'Unable to sign in. Please try again.', {}, null);
      password.value = '';
      password.focus();
    }
    toast('Sign in failed. Check your details and try again.', 'error');
  }
});

async function redirectIfSignedIn() {
  try {
    const session = await api.session();
    if (session.authenticated) window.location.replace(next);
  } catch { /* stay on the sign-in page */ }
}

redirectIfSignedIn();
username.focus();