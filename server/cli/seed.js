import { context } from './_util.js';

const { cfg, db } = context();
if (cfg.isProd) {
  console.error('Refusing to seed demo data when APP_ENV=production.');
  process.exit(1);
}
try {
  await db.seed.run();
} catch (err) {
  console.error(`Seeding failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
