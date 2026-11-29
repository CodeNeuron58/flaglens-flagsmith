import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { experimentPanelHtml, type PanelModel } from '../../src/lifecycle/panelHtml';
import { parseResults } from '../../src/lifecycle/results';

const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'experiment-results.json'), 'utf8'));

const model = (over: Partial<PanelModel> = {}): PanelModel => ({
  experimentName: 'Checkout <button> colour',
  flagName: 'checkout_button_color',
  environmentName: 'Development',
  status: 'running',
  metricName: 'Purchases',
  occurrence: true,
  labels: { control: 'control (blue)' },
  results: parseResults(fixture),
  refreshLink: 'command:flaglens.refreshExperimentResults?%5B1%2C1%5D',
  rollOutLink: 'command:flaglens.rollOutWinner?%5B1%2C1%5D',
  cspSource: 'vscode-resource:',
  ...over,
});

describe('experimentPanelHtml', () => {
  it('renders every variant with users, lift, interval and chance to win', () => {
    const html = experimentPanelHtml(model());
    expect(html).toContain('control (blue)');
    expect(html).toContain('green');
    expect(html).toContain('orange');
    expect(html).toContain('94%'); // green's chance to beat control in the fixture
    expect(html).toContain('95% credible interval');
    expect(html).toContain('No clear winner yet');
    expect(html).toContain('Refresh results');
  });

  it('escapes names and allows no scripts', () => {
    const html = experimentPanelHtml(model());
    expect(html).toContain('Checkout &lt;button&gt; colour');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("default-src 'none'");
  });

  it('says so when there are no results yet', () => {
    expect(experimentPanelHtml(model({ results: undefined }))).toContain('No results yet');
  });
});
