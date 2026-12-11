/**
 * Generates APP_KEY in .env (creating .env from .env.example if needed).
 * Refuses to overwrite an existing key unless --force is passed: rotating APP_KEY invalidates
 * sessions, pending tokens, admin TOTP secrets and relay capsules (see SECURITY.md).
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { parseArgs } from './_util.js';

const args = parseArgs();
const envPath = '.env';
if (!fs.existsSync(envPath)) {
  fs.copyFileSync('.env.example', envPath);
  console.log('Created .env from .env.example');
}
let env = fs.readFileSync(envPath, 'utf8');
const key = `base64:${crypto.randomBytes(32).toString('base64')}`;
const match = env.match(/^APP_KEY=(.*)$/m);
if (match && match[1].trim() && !args.force) {
  console.log('APP_KEY is already set. Use --force to replace it (this invalidates sessions, tokens, MFA and messaging).');
  process.exit(0);
}
env = match ? env.replace(/^APP_KEY=.*$/m, `APP_KEY=${key}`) : `${env.trimEnd()}\nAPP_KEY=${key}\n`;
fs.writeFileSync(envPath, env);
console.log('APP_KEY written to .env');
