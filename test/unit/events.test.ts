import { describe, expect, it } from 'vitest';
import { checkEvent, scanEvents } from '../../src/detect/events';

describe('scanEvents', () => {
  it('finds events for every SDK, with exact ranges', () => {
    const text = [
      "flagsmith.trackEvent('purchase', { value: 99.5 })",
      "flagsmith.trackEvent('signup', { identifier: 'u1' })",
      'flagsmith.track_event("add_to_cart", identifier="u1")',
      'client.TrackEvent("checkout:done", &flagsmith.EventOptions{})',
      'flagsmith.trackEvent("page.view", "user_42", 1.0, null, null)',
    ].join('\n');
    const refs = scanEvents(text);
    expect(refs.map((r) => r.key)).toEqual(['purchase', 'signup', 'add_to_cart', 'checkout:done', 'page.view']);
    for (const r of refs) expect(text.slice(r.start, r.end)).toBe(r.key);
  });

  it('ignores reserved $ events, variables and look-alike names', () => {
    expect(scanEvents("trackEvent('$flag_exposure'); trackEvent(name); retrackEvent('x')").map((r) => r.key)).toEqual(
      [],
    );
  });
});

describe('checkEvent', () => {
  const metrics = ['purchase', 'signup_completed'];
  it('accepts exact matches', () => expect(checkEvent('purchase', metrics)).toEqual({ status: 'ok' }));
  it('flags case-only differences, which never count', () =>
    expect(checkEvent('Purchase', metrics)).toEqual({ status: 'case', expected: 'purchase' }));
  it('suggests near misses', () =>
    expect(checkEvent('purchse', metrics)).toEqual({ status: 'near', suggestion: 'purchase' }));
  it('reports events no metric uses', () => expect(checkEvent('page_view', metrics)).toEqual({ status: 'unknown' }));
});
