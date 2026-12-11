import { describe, test, expect } from 'vitest';
import { safeNext } from '../../client/src/router.js';

describe('post-login redirects', () => {
  test('allow only same-site app/admin paths (no open redirects)', () => {
    expect(safeNext('/app/reveal', '/app')).toBe('/app/reveal');
    expect(safeNext('/admin/events/3/draw', '/admin')).toBe('/admin/events/3/draw');
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/app/../../x', '/other', null, 42]) {
      expect(safeNext(bad, '/app')).toBe('/app');
    }
  });
});
