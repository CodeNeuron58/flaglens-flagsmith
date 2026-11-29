// Finds experiment conversion events in code (trackEvent('purchase')) and checks them against
// the event names Flagsmith metrics count. Pure.
//
// Flagsmith matches metric events exactly and case-sensitively, so trackEvent('Purchase')
// against a metric on "purchase" silently records nothing for the experiment: the same kind of
// silent bug as a mistyped flag key.

import { suggest } from '../fuzzy';
import type { FlagReference } from './scan';

/** Event name characters FlagLens detects. */
const EVENT_CHARS = 'A-Za-z0-9_.:\\-';

/**
 * trackEvent('e') in JS / Node / Java, track_event("e") in Python, TrackEvent("e") in Go.
 * The event is always the first argument.
 */
export const EVENT_PATTERN = new RegExp(
  `\\b(?:trackEvent|track_event|TrackEvent)\\s*\\(\\s*(["'\`])(?<key>[${EVENT_CHARS}]+)\\1`,
  'gd',
);

export type EventReference = FlagReference;

export function scanEvents(text: string): EventReference[] {
  const out: EventReference[] = [];
  EVENT_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(EVENT_PATTERN)) {
    const span = match.indices?.groups?.key;
    const key = match.groups?.key;
    if (!span || !key || key.startsWith('$')) continue;
    out.push({ key, start: span[0], end: span[1] });
  }
  return out;
}

export type EventCheck =
  | { status: 'ok' }
  /** Same name except for letter case: never counts. */
  | { status: 'case'; expected: string }
  /** Close to a metric event: probably a typo. */
  | { status: 'near'; suggestion: string }
  /** No metric uses it; may be intentional. */
  | { status: 'unknown' };

export function checkEvent(event: string, metricEvents: readonly string[]): EventCheck {
  if (metricEvents.includes(event)) return { status: 'ok' };
  const sameCase = metricEvents.find((m) => m.toLowerCase() === event.toLowerCase());
  if (sameCase) return { status: 'case', expected: sameCase };
  const [best] = suggest(event, metricEvents, 1);
  if (best) return { status: 'near', suggestion: best };
  return { status: 'unknown' };
}
