/**
 * Runs the API (with file watching) and the Vite dev server together.
 * Open http://localhost:5173 — Vite proxies /api to the API on PORT (default 3000).
 */
import { spawn } from 'node:child_process';

const procs = [
  ['api', process.execPath, ['--watch-path=server', '--watch-path=shared', 'server/index.js']],
  ['web', process.execPath, ['node_modules/vite/bin/vite.js']],
].map(([name, cmd, args]) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const prefix = (line) => `[${name}] ${line}`;
  for (const stream of [p.stdout, p.stderr]) {
    stream.on('data', (buf) => {
      for (const line of buf.toString().split(/\r?\n/)) if (line.trim()) console.log(prefix(line));
    });
  }
  p.on('exit', (code) => {
    console.log(prefix(`exited with code ${code}`));
    shutdown(code ?? 0);
  });
  return p;
});

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) p.kill();
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
