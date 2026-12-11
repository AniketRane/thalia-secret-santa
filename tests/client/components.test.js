import { describe, test, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import GiftBox from '../../client/src/components/GiftBox.vue';
import StatusBadge from '../../client/src/components/StatusBadge.vue';
import StatCard from '../../client/src/components/StatCard.vue';
import Countdown from '../../client/src/components/Countdown.vue';
import Snowfall from '../../client/src/components/Snowfall.vue';
import { reducedMotion, countdownParts, formatBudget } from '../../client/src/lib/ui.js';

vi.mock('../../client/src/lib/vault.js', () => ({
  fetchThread: vi.fn(async () => ({
    side: 'recipient',
    profile: null,
    messages: [
      { id: 1, mine: false, text: '<img src=x onerror="window.__xss=1">Hello <b>there</b>', sentAt: new Date().toISOString(), readAt: null },
      { id: 2, mine: true, text: 'Hi Santa!', sentAt: new Date().toISOString(), readAt: new Date().toISOString() },
    ],
  })),
  sendMessage: vi.fn(async () => ({ id: 3 })),
  markRead: vi.fn(async () => ({ ok: true })),
  reportMessage: vi.fn(async () => ({ ok: true })),
}));

const { default: ChatThread } = await import('../../client/src/components/ChatThread.vue');
const vault = await import('../../client/src/lib/vault.js');

beforeEach(() => {
  reducedMotion.value = false;
});

describe('GiftBox (reveal animation)', () => {
  test('is decorative and reflects open state', async () => {
    const w = mount(GiftBox, { props: { open: false } });
    expect(w.attributes('aria-hidden')).toBe('true');
    expect(w.classes()).not.toContain('is-open');
    await w.setProps({ open: true });
    expect(w.classes()).toContain('is-open');
  });

  test('respects prefers-reduced-motion', async () => {
    reducedMotion.value = true;
    const w = mount(GiftBox, { props: { open: true } });
    expect(w.classes()).toContain('no-motion');
  });
});

describe('Snowfall', () => {
  test('is not rendered at all with reduced motion', async () => {
    reducedMotion.value = true;
    const w = mount(Snowfall);
    expect(w.find('canvas').exists()).toBe(false);
  });
  test('is hidden from assistive technology and ignores pointer events', () => {
    const w = mount(Snowfall);
    const c = w.find('canvas');
    expect(c.attributes('aria-hidden')).toBe('true');
    expect(c.classes()).toContain('pointer-events-none');
  });
});

describe('ChatThread (anonymous messages)', () => {
  test('renders message text as text — never as HTML', async () => {
    const w = mount(ChatThread, { props: { role: 'receiving', otherLabel: 'Your Secret Santa' } });
    await flushPromises();
    expect(w.html()).toContain('&lt;img src=x');
    expect(w.find('img').exists()).toBe(false);
    expect(w.find('b').exists()).toBe(false);
    expect(window.__xss).toBeUndefined();
    expect(w.text()).toContain('Your Secret Santa');
    expect(w.text()).toContain('You');
    expect(vault.markRead).toHaveBeenCalledWith('receiving', 1);
  });

  test('send button is disabled until text is entered; character counter updates', async () => {
    const w = mount(ChatThread, { props: { role: 'giving', otherLabel: 'Bella', maxChars: 20 } });
    await flushPromises();
    const send = w.get('button[aria-label="Send message"]');
    expect(send.attributes('disabled')).toBeDefined();
    await w.get('textarea').setValue('Hello!');
    expect(send.attributes('disabled')).toBeUndefined();
    expect(w.text()).toContain('14 left');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(vault.sendMessage).toHaveBeenCalledWith('giving', 'Hello!');
  });

  test('the composer has an accessible label and keyboard shortcut', async () => {
    const w = mount(ChatThread, { props: { role: 'giving', otherLabel: 'Bella' } });
    await flushPromises();
    const ta = w.get('textarea');
    expect(w.get(`label[for="${ta.attributes('id')}"]`).text()).toContain('Bella');
    await ta.setValue('Ctrl enter works');
    vault.sendMessage.mockClear();
    await ta.trigger('keydown', { key: 'Enter', ctrlKey: true });
    await flushPromises();
    expect(vault.sendMessage).toHaveBeenCalled();
  });

  test('read-only conversations hide the composer', async () => {
    const w = mount(ChatThread, { props: { role: 'giving', otherLabel: 'Bella', readOnly: true } });
    await flushPromises();
    expect(w.find('textarea').exists()).toBe(false);
    expect(w.text()).toContain('closed');
  });
});

describe('admin status components', () => {
  test('StatusBadge shows human labels for each stage', () => {
    expect(mount(StatusBadge, { props: { stage: 'drawn' } }).text()).toBe('Has drawn');
    expect(mount(StatusBadge, { props: { stage: 'not_drawn' } }).text()).toBe('Yet to draw');
    expect(mount(StatusBadge, { props: { stage: 'invited' } }).text()).toBe('Invited');
  });

  test('StatCard exposes progress accessibly', () => {
    const w = mount(StatCard, { props: { label: 'Verified', value: 15, total: 20 } });
    const bar = w.get('[role="progressbar"]');
    expect(bar.attributes('aria-valuenow')).toBe('75');
    expect(bar.attributes('aria-label')).toContain('Verified');
  });

  test('Countdown announces time remaining and hides when done', async () => {
    const future = new Date(Date.now() + 2 * 86400_000 + 3 * 3600_000 + 60_000).toISOString();
    const w = mount(Countdown, { props: { to: future } });
    await nextTick();
    expect(w.get('[role="timer"]').attributes('aria-label')).toMatch(/^2 days, 3 hours/);
    const past = mount(Countdown, { props: { to: new Date(Date.now() - 1000).toISOString() } });
    expect(past.find('[role="timer"]').exists()).toBe(false);
  });
});

describe('ui helpers', () => {
  test('countdownParts', () => {
    const now = Date.UTC(2026, 11, 1);
    expect(countdownParts(new Date(now + 90_061_000).toISOString(), now)).toMatchObject({ days: 1, hours: 1, minutes: 1, seconds: 1, done: false });
  });
  test('formatBudget', () => {
    expect(formatBudget({ min: 500, max: 1000, currency: 'INR' })).toMatch(/500.*1,000/);
    expect(formatBudget({ min: null, max: null })).toBeNull();
  });
});
