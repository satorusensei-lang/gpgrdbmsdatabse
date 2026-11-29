// Netlify Server entry: runs the existing Express app on Netlify.
// Static pages/assets in "public" are served by Netlify's CDN; this server
// handles the API (/api/*), backed by Netlify Database (PostgreSQL).
import { createRequire } from 'node:module';
import { onShutdown } from '@netlify/server';

const require = createRequire(import.meta.url);
const { app, db } = require('../../server.js');

// Create tables (idempotent) and seed if a seed file is present.
await db.init();

onShutdown(async ({ drained }) => {
  await drained;
  await db.close();
});

app.listen(Number(process.env.PORT) || 3000);

export const config = {
  path: '/api/*',
};
