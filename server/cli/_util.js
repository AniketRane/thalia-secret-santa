import readline from 'node:readline';
import { loadConfig } from '../config.js';
import { createDb } from '../db/index.js';

export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) out[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

export function context() {
  try {
    const cfg = loadConfig();
    return { cfg, db: createDb(cfg.db) };
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

/** Prompts without echoing the typed characters (for passwords). */
export function promptHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('No interactive terminal available. Set ADMIN_PASSWORD in the environment instead.'));
      return;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.includes(question)) rl.output.write(s);
      else rl.output.write(s.includes('\n') || s.includes('\r') ? '\n' : '');
    };
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}
