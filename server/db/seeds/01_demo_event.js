/**
 * Demo data for LOCAL DEVELOPMENT ONLY. Every person here is fictional and uses the reserved
 * example.com domain, so no real employee data and no real mailbox is ever involved.
 * No admin account is seeded — create one with `npm run admin:create` (no default passwords).
 */
const DAY = 86400_000;

const FAKE_PEOPLE = [
  ['Aarav Demo', 'aarav.demo@example.com'],
  ['Bella Sample', 'bella.sample@example.com'],
  ['Chen Placeholder', 'chen.placeholder@example.com'],
  ['Divya Testwala', 'divya.testwala@example.com'],
  ['Elias Fictional', 'elias.fictional@example.com'],
  ['Farah Mockingbird', 'farah.mockingbird@example.com'],
  ['Gautam Example', 'gautam.example@example.com'],
];

export async function seed(knex) {
  if (process.env.APP_ENV === 'production') {
    throw new Error('Refusing to seed demo data in production.');
  }
  const existing = await knex('events').where({ title: 'Thalia Secret Santa 2026 (Demo)' }).first('id');
  if (existing) {
    console.log('Demo event already exists; skipping.');
    return;
  }
  const now = Date.now();
  const year = new Date().getFullYear();
  const exchange = Date.UTC(year, 11, 23, 11, 30);
  const [row] = await knex('events').insert(
    {
      title: 'Thalia Secret Santa 2026 (Demo)',
      organisation_name: 'Thalia Technologies Pvt. Ltd.',
      description:
        'Welcome to our office Secret Santa! Join by verifying your email, then come back after the draw to discover who you will be surprising this Christmas.',
      status: 'draft',
      draw_opens_at: null,
      draw_closes_at: now + 7 * DAY,
      exchange_at: exchange > now ? exchange : now + 10 * DAY,
      budget_min: 500,
      budget_max: 1000,
      currency: 'INR',
      guidelines: 'Keep it thoughtful and office-friendly.\nHandmade gifts are very welcome.\nPlease wrap your gift and add the recipient’s name on the tag.',
      location: 'Pantry, 4th floor — Christmas party',
      messaging_enabled: true,
      wishlist_enabled: true,
      created_at: now,
      updated_at: now,
    },
    ['id'],
  );
  const eventId = typeof row === 'object' ? row.id : row;
  await knex('participants').insert(
    FAKE_PEOPLE.map(([name, email]) => ({ event_id: eventId, name, email, created_at: now, updated_at: now })),
  );
  console.log(`Seeded demo event #${eventId} with ${FAKE_PEOPLE.length} fictional participants (draft).`);
}
