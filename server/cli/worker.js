/**
 * Standalone queue worker. Use this when RUN_WORKER_IN_PROCESS=false (e.g. to run the web
 * process and the worker as separate containers/services).
 */
import { loadConfig } from '../config.js';
import { buildApp } from '../app.js';

const cfg = loadConfig();
const app = await buildApp({ cfg });
await app.ready();
app.jobs.start();
app.log.info('worker running; press Ctrl+C to stop');

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
