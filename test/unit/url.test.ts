import { describe, expect, it } from 'vitest';
import {
  featureDashboardLink,
  guessDashboardUrl,
  normaliseServerUrl,
  serverLabel,
} from '../../src/api/url';

describe('normaliseServerUrl', () => {
  it.each([
    ['http://localhost:8000', 'http://localhost:8000'],
    ['http://localhost:8000/', 'http://localhost:8000'],
    ['http://localhost:8000/api/v1/', 'http://localhost:8000'],
    ['localhost:8000', 'http://localhost:8000'],
    ['127.0.0.1:8000/api/v1', 'http://127.0.0.1:8000'],
    ['flags.example.com', 'https://flags.example.com'],
    ['https://api.flagsmith.com/api/v1/', 'https://api.flagsmith.com'],
    ['  https://example.com/flagsmith/  ', 'https://example.com/flagsmith'],
  ])('%s -> %s', (input, expected) => {
    expect(normaliseServerUrl(input)).toBe(expected);
  });

  it.each(['', '   ', 'ftp://example.com', 'http://'])('rejects %j', (input) => {
    expect(normaliseServerUrl(input)).toBeUndefined();
  });
});

describe('dashboard helpers', () => {
  it('maps Flagsmith Cloud API to the app dashboard', () => {
    expect(guessDashboardUrl('https://api.flagsmith.com')).toBe('https://app.flagsmith.com');
  });

  it('uses the same origin for self-hosted servers', () => {
    expect(guessDashboardUrl('http://localhost:8000')).toBe('http://localhost:8000');
  });

  it('builds a feature link', () => {
    expect(featureDashboardLink('http://localhost:8000/', 1, 'envKey', 42)).toBe(
      'http://localhost:8000/project/1/environment/envKey/features?feature=42',
    );
  });

  it('labels servers compactly', () => {
    expect(serverLabel('http://localhost:8000')).toBe('localhost:8000');
    expect(serverLabel('https://example.com/flagsmith')).toBe('example.com/flagsmith');
  });
});
