'use strict';

const path = require('node:path');
const express = require('express');
const db = require('./src/db');
const api = require('./src/routes');
const auth = require('./src/auth');
const config = require('./src/config');

const app = express();
const publicDir = path.join(__dirname, 'public');

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

app.use(express.json({ limit: '32kb' }));
app.use(express.urlencoded({ extended: false }));

app.use(auth.attachUser);
app.use('/api/auth', auth.router);

app.get('/api/health', async (req, res) => {
  try {
    const total = await db.countStudents();
    const driver = db.getDriver();
    res.json({
      status: 'ok',
      database: driver.kind,
      table: config.tableName,
      total,
    });
  } catch (error) {
    res.status(503).json({ status: 'error', error: error.message });
  }
});

app.use(auth.guard);
app.use('/api', api);

app.use(express.static(publicDir, { extensions: ['html'], etag: true }));

// Friendly fallback for page-style URLs (e.g. /students), never for assets.
app.get('*', (req, res, next) => {
  if (path.extname(req.path)) {
    return next();
  }
  return res.sendFile(path.join(publicDir, 'index.html'));
});

app.use((req, res) => {
  res.status(404).type('text/plain').send('404 - Page not found');
});

app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error('[server]', error);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';

async function start() {
  try {
    await db.init();
    const server = app.listen(port, host, () => {
      console.log('');
      console.log(`  GPG Student Database`);
      console.log(`  ${config.institute} - ${config.department}`);
      console.log(`  Semester ${config.semester} | ${config.academicYear} | ${config.term}`);
      console.log(`  Running at http://localhost:${port}`);
      console.log('');
    });

    const shutdown = async (signal) => {
      console.log(`\n[server] ${signal} received, shutting down...`);
      server.close(async () => {
        await db.close();
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 5000).unref();
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (error) {
    console.error('[server] failed to start:', error);
    process.exit(1);
  }
}

// Start a standalone server only when run directly (`npm start`). On Netlify,
// netlify/server/index.mjs imports the app and starts it instead.
if (require.main === module) {
  start();
}

module.exports = app;
module.exports.app = app;
module.exports.db = db;
module.exports.config = config;
