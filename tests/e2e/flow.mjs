/**
 * Browser end-to-end smoke test against a running dev server (MAIL_DRIVER=log).
 *
 *   node tests/e2e/flow.mjs [baseUrl] [adminEmail] [adminPassword]
 *
 * Drives a locally installed Edge/Chrome (playwright-core, no browser download), exercising the
 * real in-browser Web Crypto: organiser opens the demo event, three participants verify and
 * create keys, the organiser runs the draw, participants reveal and exchange messages.
 * Screenshots are written to storage/screenshots/. Fails on any console error or CSP violation.
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const BASE = process.argv[2] ?? 'http://localhost:3000';
const ADMIN_EMAIL = process.argv[3] ?? 'organiser@example.com';
const ADMIN_PASSWORD = process.argv[4] ?? process.env.ADMIN_PASSWORD;
const OUT = 'storage/screenshots';
fs.mkdirSync(OUT, { recursive: true });

const EXECUTABLES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const executablePath = EXECUTABLES.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error('No Chrome/Edge found');

const browser = await chromium.launch({ executablePath, headless: true });
const problems = [];

async function newPage(name, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' && !/401|409|Failed to load resource/.test(m.text())) problems.push(`[${name}] console: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`[${name}] pageerror: ${e.message}`));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
  });
  return page;
}

const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });

async function mailboxLink(to, pattern) {
  for (let i = 0; i < 30; i++) {
    const { emails } = await (await fetch(`${BASE}/api/dev/mailbox`)).json();
    for (const m of emails.filter((e) => e.to === to)) {
      const html = await (await fetch(`${BASE}/api/dev/mailbox/${m.id}`)).text();
      const match = html.match(pattern);
      if (match) return match[0].replace(/&amp;/g, '&');
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`no email for ${to}`);
}

try {
  // ---------------------------------------------------------------- landing
  const landing = await newPage('landing');
  await landing.goto(BASE);
  await landing.getByRole('heading', { name: /A little mystery/ }).waitFor();
  await shot(landing, '01-landing');
  const mobile = await newPage('mobile', { width: 390, height: 844 });
  await mobile.goto(BASE);
  await shot(mobile, '02-landing-mobile');

  // ---------------------------------------------------------------- organiser
  const admin = await newPage('admin');
  await admin.goto(`${BASE}/admin/login`);
  await admin.getByLabel('Email').fill(ADMIN_EMAIL);
  await admin.getByLabel('Password').fill(ADMIN_PASSWORD);
  await admin.getByRole('button', { name: 'Sign in' }).click();
  await admin.getByRole('heading', { name: 'Secret Santa events' }).waitFor();
  await shot(admin, '03-admin-events');
  await admin.getByRole('link', { name: /Thalia Secret Santa 2026 \(Demo\)/ }).click();
  await admin.getByText('Next step').waitFor();
  const openBtn = admin.getByRole('button', { name: /Open & send invitations/ });
  if (await openBtn.count()) await openBtn.click();
  await admin.getByText(/ready for the draw/).first().waitFor();
  await shot(admin, '04-admin-dashboard');

  // ---------------------------------------------------------------- participants join
  const joiners = ['aarav.demo@example.com', 'bella.sample@example.com', 'chen.placeholder@example.com'];
  const pages = {};
  for (const [i, email] of joiners.entries()) {
    const link = await mailboxLink(email, /http[^"]+\/verify\?token=[A-Za-z0-9_-]+/);
    const page = await newPage(email, i === 0 ? { width: 390, height: 844 } : undefined);
    await page.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
    await page.getByRole('button', { name: /Verify my email/ }).click();
    await page.getByRole('heading', { name: /Welcome,/ }).waitFor();
    if (i === 0) await shot(page, '05-onboarding-welcome-mobile');
    await page.getByRole('link', { name: 'Go to my page' }).click();
    await page.getByText(/now we wait for the draw/i).waitFor();
    pages[email] = { page };
  }
  await pages[joiners[1]].page.goto(`${BASE}/app`);
  await pages[joiners[1]].page.getByText(/now we wait for the draw/i).waitFor();
  await shot(pages[joiners[1]].page, '07-participant-home-before-draw');

  // wishlist before the draw (bella)
  const bella = pages[joiners[1]].page;
  await bella.goto(`${BASE}/app/wishlist`);
  await bella.getByLabel('Hobbies & interests').fill('Board games, filter coffee, trekking');
  await bella.getByLabel('Please avoid').fill('Scented candles');
  await bella.getByRole('button', { name: 'Save wishlist' }).click();
  await bella.getByText(/Wishlist saved/).waitFor();

  // ---------------------------------------------------------------- participants list + draw
  await admin.getByRole('link', { name: 'Participants' }).click();
  await admin.getByRole('table').waitFor();
  await shot(admin, '08-admin-participants');
  await admin.getByRole('link', { name: 'Draw', exact: true }).click();
  await admin.getByRole('button', { name: /Run the draw/ }).click();
  await admin.getByLabel(/Type the event title/).fill('Thalia Secret Santa 2026 (Demo)');
  await shot(admin, '09-admin-draw-confirm');
  await admin.getByRole('button', { name: 'Run the draw', exact: true }).click();
  await admin.getByText(/7 secret pairings/).waitFor(); // everyone on the list, not just the 3 who signed in
  await admin.getByRole('button', { name: /Email participants: draw is ready/ }).click();
  await admin.getByText(/Participants were emailed/).waitFor();
  await shot(admin, '10-admin-draw-complete');

  // ---------------------------------------------------------------- reveal
  const names = {};
  for (const [i, email] of joiners.entries()) {
    const { page } = pages[email];
    await page.goto(`${BASE}/app/reveal`);
    await page.getByRole('button', { name: /Reveal my recipient/ }).click();
    const name = page.getByTestId('recipient-name');
    await name.waitFor({ timeout: 15000 });
    names[email] = (await name.textContent()).trim();
    await page.waitForTimeout(1200);
    if (i === 0) await shot(page, '11-reveal-mobile');
    if (i === 2) await shot(page, '12-reveal-desktop');
  }
  const recipients = Object.values(names);
  if (new Set(recipients).size !== 3) problems.push(`recipients not unique: ${recipients}`);

  // Admin draw page must not contain any pairing information.
  const draw = await admin.content();
  if (/recipient is|→/.test(draw)) problems.push('admin draw page contains pairing-like text');

  // ---------------------------------------------------------------- messaging
  const santaOfBella = joiners.find((e) => names[e] === 'Bella Sample');
  const sPage = pages[santaOfBella].page;
  await sPage.goto(`${BASE}/app/messages?tab=giving`);
  await sPage.getByRole('tab', { name: /My recipient/ }).waitFor();
  await sPage.getByLabel(/Write a message to/).fill('Hi Bella! What kind of board games do you enjoy?');
  await sPage.getByRole('button', { name: 'Send message' }).click();
  await sPage.getByText('What kind of board games').waitFor();
  await shot(sPage, '13-messages-santa');

  await bella.goto(`${BASE}/app/messages`);
  await bella.getByText('What kind of board games').waitFor();
  await bella.getByLabel(/Write a message to/).fill('Co-op games like Pandemic are my favourite!');
  await bella.getByRole('button', { name: 'Send message' }).click();
  await bella.getByText('Co-op games like Pandemic').waitFor();
  const bellaHtml = await bella.content();
  const santaName = { 'aarav.demo@example.com': 'Aarav Demo', 'chen.placeholder@example.com': 'Chen Placeholder' }[santaOfBella];
  if (bellaHtml.includes(santaName) && names['bella.sample@example.com'] !== santaName) problems.push('santa identity leaked to recipient');
  await shot(bella, '14-messages-recipient');

  // santa sees Bella's wishlist on the reveal page
  await sPage.goto(`${BASE}/app/reveal`);
  await sPage.getByText('Board games, filter coffee, trekking').waitFor({ timeout: 15000 });
  await shot(sPage, '15-reveal-with-wishlist');

  // new device: just sign in with an emailed code — no recovery code
  const fresh = await newPage('fresh-device');
  await fresh.goto(`${BASE}/`);
  await fresh.getByLabel('Work email').fill('chen.placeholder@example.com');
  await fresh.getByRole('button', { name: /Email me a sign-in code/ }).click();
  await fresh.getByLabel('Sign-in code').waitFor();
  const signinUrl = await mailboxLink('chen.placeholder@example.com', /http[^"]+\/signin\/confirm\?token=[A-Za-z0-9_-]+/);
  await fresh.goto(signinUrl.replace(/^https?:\/\/[^/]+/, BASE));
  await fresh.getByRole('button', { name: 'Sign me in' }).click();
  await fresh.waitForURL(/\/app/);
  await fresh.goto(`${BASE}/app/reveal`);
  await fresh.getByTestId('recipient-name').waitFor({ timeout: 20000 });
  await shot(fresh, '16-new-device-reveal');
  if ((await fresh.getByTestId('recipient-name').textContent()).trim() !== names['chen.placeholder@example.com']) {
    problems.push('assignment changed on new device');
  }

  await admin.goto(`${BASE}/admin/events/1`);
  await admin.getByText(/have revealed their recipient/).waitFor();
  await shot(admin, '17-admin-dashboard-after');
  await admin.goto(`${BASE}/admin/events/1/communications`);
  await admin.getByRole('heading', { name: /Delivery log/ }).waitFor();
  await shot(admin, '18-admin-communications');
} catch (err) {
  problems.push(`FAILED: ${err.message.split('\n')[0]}`);
} finally {
  await browser.close();
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`E2E flow passed. Screenshots in ${OUT}/`);
