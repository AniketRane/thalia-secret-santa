import { context, parseArgs } from './_util.js';

const args = parseArgs();
const command = args._[0] ?? 'latest';
const { db } = context();

try {
  if (command === 'latest') {
    const [batch, log] = await db.migrate.latest();
    console.log(log.length ? `Batch ${batch}: applied ${log.length} migration(s)\n  ${log.join('\n  ')}` : 'Database is up to date.');
  } else if (command === 'rollback') {
    const [batch, log] = await db.migrate.rollback();
    console.log(log.length ? `Rolled back batch ${batch}: ${log.join(', ')}` : 'Nothing to roll back.');
  } else if (command === 'status') {
    console.log(`Current version: ${await db.migrate.currentVersion()}`);
    const [done, pending] = await db.migrate.list();
    console.log(`Applied: ${done.length}, pending: ${pending.length}`);
  } else {
    console.error('Usage: npm run migrate [-- latest|rollback|status]');
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`Migration failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
