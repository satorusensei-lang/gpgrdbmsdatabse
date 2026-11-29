'use strict';

/**
 * Generates a scrypt password hash for APP_PASSWORD_HASH.
 *
 * Usage: node scripts/hash-password.js [password]
 * With no argument the password is read interactively (not echoed).
 */

const readline = require('node:readline');
const auth = require('../src/auth');

function hash(password) {
  if (!password || password.length < 8) {
    console.error('Password must be at least 8 characters.');
    process.exit(1);
    return;
  }
  const value = auth.hashPassword(password);
  console.log('');
  console.log('Add this to your environment (Replit: Secrets panel):');
  console.log('');
  console.log(`  APP_PASSWORD_HASH=${value}`);
  console.log('');
  console.log('The plain-text password is never stored by the application.');
}

const provided = process.argv.slice(2).join(' ');

if (provided) {
  hash(provided);
} else {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  process.stdout.write('New administrator password: ');
  rl.question('', (password) => {
    rl.close();
    hash(password.trim());
  });
  rl._writeToOutput = function (string) {
    if (string.trim() === 'New administrator password: ') {
      process.stdout.write(string);
    } else if (string.charCodeAt(0) === 13) {
      process.stdout.write('\n');
    }
  };
}