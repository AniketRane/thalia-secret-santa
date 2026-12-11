import { loadConfig } from './config.js';
import { buildApp } from './app.js';

let cfg;
try {
  cfg = loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const app = await buildApp({ cfg });

try {
  const [{ version }] = await app.db.migrate.currentVersion().then((v) => [{ version: v }]);
  if (version === 'none') {
    app.log.warn('Database has no migrations applied. Run `npm run migrate` first.');
  }
} catch {
  app.log.warn('Could not check database migrations.');
}

if (cfg.queue.runWorkerInProcess) app.jobs.start();

await app.listen({ host: cfg.host, port: cfg.port });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  });
}
