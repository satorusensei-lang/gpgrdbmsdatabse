'use strict';

/**
 * Lightweight session authentication for the GPG Student Database.
 *
 * - Credentials come from APP_USERNAME / APP_PASSWORD (documented defaults).
 * - Sessions are stateless, HMAC-signed cookies (HttpOnly, SameSite=Lax).
 * - No database tables or external services are required.
 */

const crypto = require('node:crypto');
const express = require('express');

const COOKIE_NAME = 'gpg_session';
const DEFAULT_USERNAME = 'admin';
const DEFAULT_PASSWORD = 'gpg@2026';
const SESSION_HOURS = 12;
const REMEMBER_DAYS = 30;
const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;

const secret = process.env.SESSION_SECRET || 'gpg-student-database-dev-secret-2026';

const attempts = new Map();

function configuredCredentials() {
  return {
    username: String(process.env.APP_USERNAME || DEFAULT_USERNAME).trim().toLowerCase(),
    password: String(process.env.APP_PASSWORD || DEFAULT_PASSWORD),
    passwordHash: process.env.APP_PASSWORD_HASH ? String(process.env.APP_PASSWORD_HASH) : null,
  };
}

function safeEqual(left, right) {
  const a = crypto.createHash('sha256').update(String(left)).digest();
  const b = crypto.createHash('sha256').update(String(right)).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies a password against APP_PASSWORD_HASH (scrypt) when configured,
 * falling back to a timing-safe comparison with APP_PASSWORD.
 * Format: scrypt$<salt-hex>$<key-hex>
 */
function verifyPassword(password, credentials) {
  if (credentials.passwordHash) {
    const parts = credentials.passwordHash.split('$');
    if (parts.length === 3 && parts[0] === 'scrypt' && parts[1] && parts[2]) {
      const key = Buffer.from(parts[2], 'hex');
      const expected = crypto.scryptSync(password, Buffer.from(parts[1], 'hex'), key.length);
      return key.length === expected.length && crypto.timingSafeEqual(key, expected);
    }
    console.error('[auth] APP_PASSWORD_HASH is malformed; expected scrypt$<salt>$<key>');
    return false;
  }
  return safeEqual(password, credentials.password);
}

function hashPassword(password, secret) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

/** Credentials are never exposed to the client. */
function credentialsStatus() {
  const credentials = configuredCredentials();
  return {
    username: credentials.username,
    passwordHashConfigured: Boolean(credentials.passwordHash),
  };
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function verify(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;

  const [body, signature] = token.split('.');
  if (!body || !signature) return null;

  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const provided = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (provided.length !== expectedBuffer.length) return null;
  if (!crypto.timingSafeEqual(provided, expectedBuffer)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return null;
    if (payload.exp * 1000 <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;

  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }

  return cookies;
}

function attachUser(req, res, next) {
  const token = parseCookies(req.headers.cookie || '')[COOKIE_NAME];
  const session = verify(token);
  req.user = session ? { username: session.sub } : null;
  req.session = session;
  next();
}

function isPublicPath(pathname) {
  if (pathname === '/' || pathname === '') return false;
  if (pathname === '/login' || pathname === '/login.html') return true;
  if (pathname === '/favicon.svg' || pathname === '/manifest.webmanifest') return true;
  if (pathname.startsWith('/css/') || pathname.startsWith('/js/')) return true;
  if (pathname.startsWith('/assets/')) return true;
  if (pathname === '/api/health') return true;
  if (pathname.startsWith('/api/auth/')) return true;
  return false;
}

function guard(req, res, next) {
  if (req.user || isPublicPath(req.path)) return next();

  if (req.path.startsWith('/api/')) {
    return res.status(401).json({
      error: 'Your session has expired. Please sign in again.',
      code: 'UNAUTHENTICATED',
    });
  }

  const target = encodeURIComponent(req.originalUrl || '/');
  return res.redirect(`/login.html?next=${target}`);
}

function clientKey(req) {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function recentAttempts(key) {
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= Date.now()) {
    attempts.delete(key);
    return null;
  }
  return entry;
}

function recordFailure(key) {
  const entry = recentAttempts(key) || { count: 0, resetAt: Date.now() + ATTEMPT_WINDOW_MS };
  entry.count += 1;
  attempts.set(key, entry);
  return entry;
}

function cookieOptions(req, maxAgeSeconds) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    path: '/',
    ...(maxAgeSeconds ? { maxAge: maxAgeSeconds * 1000 } : {}),
  };
}

const router = express.Router();

router.post('/login', (req, res) => {
  const key = clientKey(req);
  const limited = recentAttempts(key);
  if (limited && limited.count >= MAX_ATTEMPTS) {
    return res.status(429).json({
      error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
    });
  }

  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const remember = req.body?.remember === true;

  const errors = {};
  if (!username) errors.username = 'Username is required.';
  if (!password) errors.password = 'Password is required.';

  if (Object.keys(errors).length > 0) {
    return res.status(422).json({ error: 'Enter your username and password.', errors });
  }

  const credentials = configuredCredentials();
  const usernameMatches = safeEqual(username.toLowerCase(), credentials.username);
  const passwordMatches = verifyPassword(password, credentials);

  if (!usernameMatches || !passwordMatches) {
    recordFailure(key);
    return res.status(401).json({ error: 'Incorrect username or password.' });
  }

  attempts.delete(key);

  const maxAge = remember ? REMEMBER_DAYS * 24 * 60 * 60 : SESSION_HOURS * 60 * 60;
  const now = Math.floor(Date.now() / 1000);
  const token = sign({ sub: credentials.username, iat: now, exp: now + maxAge });

  res.cookie(COOKIE_NAME, token, cookieOptions(req, maxAge));
  return res.json({
    authenticated: true,
    user: { username: credentials.username, role: 'Administrator' },
    expiresAt: (now + maxAge) * 1000,
    remember,
  });
});

router.post('/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, cookieOptions(req));
  return res.json({ authenticated: false });
});

router.get('/session', (req, res) => {
  if (!req.user) {
    return res.json({ authenticated: false, security: credentialsStatus() });
  }

  return res.json({
    authenticated: true,
    user: { username: req.user.username, role: 'Administrator' },
    expiresAt: req.session.exp * 1000,
    security: credentialsStatus(),
  });
});

router.use((req, res) => {
  res.status(404).json({ error: 'Authentication endpoint not found.' });
});

module.exports = {
  router,
  attachUser,
  guard,
  hashPassword,
  credentialsStatus,
  COOKIE_NAME,
};
