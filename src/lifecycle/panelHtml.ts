// HTML for the experiment panel (a webview). Pure: no scripts, theme colours only, and links
// are VS Code command URIs so the panel needs no JavaScript at all.

import { percent, signedPercent, verdict, type ParsedResults, type VariantResult } from './results';

export interface PanelModel {
  experimentName: string;
  flagName: string;
  environmentName: string;
  status: string;
  hypothesis?: string;
  metricName: string;
  occurrence: boolean;
  /** Variant key -> label, e.g. "green" or "control (blue)". */
  labels: Record<string, string>;
  results: ParsedResults | undefined;
  /** command: URIs, already encoded */
  refreshLink?: string;
  rollOutLink?: string;
  cspSource: string;
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Maps a lift (e.g. -0.5 … +1.5) onto 0–100% of the interval track. */
function scale(value: number, min: number, max: number): number {
  if (max <= min) return 50;
  return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
}

export function experimentPanelHtml(m: PanelModel): string {
  const metric = m.results?.metrics[0];
  const v = verdict(m.results, metric, m.occurrence);
  const label = (key: string) => escapeHtml(m.labels[key] ?? key);
  const arms: { variant: VariantResult; control: boolean }[] = metric?.control
    ? [{ variant: metric.control, control: true }, ...metric.variants.map((variant) => ({ variant, control: false }))]
    : [];
  const maxRate = Math.max(0.0001, ...arms.map((a) => a.variant.mean));
  const lows = metric?.variants.map((x) => x.ciLow).filter((x): x is number => x !== undefined) ?? [];
  const highs = metric?.variants.map((x) => x.ciHigh).filter((x): x is number => x !== undefined) ?? [];
  const ciMin = Math.min(0, ...lows);
  const ciMax = Math.max(0, ...highs);

  const verdictHtml = (() => {
    switch (v.kind) {
      case 'none':
        return '<p class="note">No results yet. Refresh to compute them.</p>';
      case 'error':
        return '<p class="note bad">Flagsmith couldn\'t compute results. Check the warehouse connection.</p>';
      case 'collecting':
        return `<p class="note">Collecting data: ${v.users} of ${v.needed} users in the smallest group${m.occurrence ? ', and at least 5 conversions each' : ''}. Too early to call.</p>`;
      case 'mismatch':
        return '<p class="note bad">Sample ratio mismatch: the traffic split doesn\'t match the configured one. Don\'t act on these results.</p>';
      case 'winner':
        return `<p class="note good"><strong>${label(v.variant.key)} wins</strong>: ${percent(v.variant.chanceToWin)} chance to beat control, ${signedPercent(v.variant.lift)} lift.</p>`;
      case 'no-winner':
        return v.best
          ? `<p class="note">No clear winner yet: best is ${label(v.best.key)} at ${percent(v.best.chanceToWin)} (needs 95%).</p>`
          : '<p class="note">No clear winner yet.</p>';
    }
  })();

  const rows = arms
    .map(({ variant, control }) => {
      const rate = m.occurrence ? `${variant.total} of ${variant.users} (${percent(variant.mean, 1)})` : variant.mean.toFixed(2);
      const chance = control ? '' : percent(variant.chanceToWin);
      const ci =
        control || variant.ciLow === undefined || variant.ciHigh === undefined
          ? ''
          : `<div class="ci" title="95% credible interval for the lift: ${signedPercent(variant.ciLow)} to ${signedPercent(variant.ciHigh)}">
               <span class="zero" style="left:${scale(0, ciMin, ciMax)}%"></span>
               <span class="range" style="left:${scale(variant.ciLow, ciMin, ciMax)}%;width:${scale(variant.ciHigh, ciMin, ciMax) - scale(variant.ciLow, ciMin, ciMax)}%"></span>
               <span class="point" style="left:${scale(variant.lift ?? 0, ciMin, ciMax)}%"></span>
             </div>
             <div class="small">${signedPercent(variant.ciLow)} to ${signedPercent(variant.ciHigh)}</div>`;
      return `<tr>
        <th scope="row">${label(variant.key)}${control ? ' <span class="tag">control</span>' : ''}</th>
        <td>${variant.users}</td>
        <td><div class="bar"><span style="width:${(variant.mean / maxRate) * 100}%"></span></div><div class="small">${rate}</div></td>
        <td>${control ? '' : signedPercent(variant.lift)}</td>
        <td>${ci}</td>
        <td>${control ? '' : `<div class="bar win"><span style="width:${(variant.chanceToWin ?? 0) * 100}%"></span></div><div class="small">${chance}</div>`}</td>
      </tr>`;
    })
    .join('\n');

  const asOf = m.results?.asOf ? `as of ${escapeHtml(new Date(m.results.asOf).toLocaleString())}` : '';
  const actions = [
    m.refreshLink ? `<a class="button" href="${m.refreshLink}">Refresh results</a>` : '',
    m.rollOutLink ? `<a class="button primary" href="${m.rollOutLink}">${v.kind === 'winner' ? 'Roll out the winner…' : 'End experiment…'}</a>` : '',
  ].join(' ');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${m.cspSource} 'unsafe-inline';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(m.experimentName)}</title>
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 1.2rem 1.5rem; }
  h1 { font-size: 1.3rem; margin-bottom: .2rem; }
  .meta, .small { color: var(--vscode-descriptionForeground); font-size: .85em; }
  .hypothesis { font-style: italic; }
  table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
  th, td { text-align: left; padding: .45rem .6rem; border-bottom: 1px solid var(--vscode-panel-border); vertical-align: top; }
  thead th { font-weight: 600; color: var(--vscode-descriptionForeground); }
  .bar { height: .55rem; background: var(--vscode-editorWidget-background); border-radius: 3px; min-width: 6rem; overflow: hidden; }
  .bar span { display: block; height: 100%; background: var(--vscode-charts-blue); }
  .bar.win span { background: var(--vscode-charts-green); }
  .ci { position: relative; height: .7rem; min-width: 8rem; background: var(--vscode-editorWidget-background); border-radius: 3px; }
  .ci .range { position: absolute; top: .2rem; height: .3rem; background: var(--vscode-charts-purple); border-radius: 2px; }
  .ci .point { position: absolute; top: 0; width: 2px; height: .7rem; background: var(--vscode-foreground); }
  .ci .zero { position: absolute; top: 0; width: 1px; height: .7rem; background: var(--vscode-descriptionForeground); opacity: .6; }
  .tag { font-size: .75em; padding: 0 .35rem; border-radius: 3px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .note { padding: .6rem .8rem; border-left: 3px solid var(--vscode-charts-blue); background: var(--vscode-textBlockQuote-background); }
  .note.good { border-color: var(--vscode-charts-green); }
  .note.bad { border-color: var(--vscode-charts-red); }
  .button { display: inline-block; padding: .35rem .8rem; margin-right: .4rem; border-radius: 2px; text-decoration: none;
    background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
</style>
</head>
<body>
  <h1>${escapeHtml(m.experimentName)}</h1>
  <div class="meta">Flag <code>${escapeHtml(m.flagName)}</code> · ${escapeHtml(m.status)} in ${escapeHtml(m.environmentName)} · metric ${escapeHtml(m.metricName)} ${asOf ? `· ${asOf}` : ''}</div>
  ${m.hypothesis ? `<p class="hypothesis">${escapeHtml(m.hypothesis)}</p>` : ''}
  ${verdictHtml}
  ${
    arms.length
      ? `<table>
    <thead><tr><th>Variant</th><th>Users</th><th>${m.occurrence ? 'Converted' : 'Mean'}</th><th>Lift</th><th>95% credible interval (lift)</th><th>Chance to beat control</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`
      : ''
  }
  <p>${actions}</p>
  <p class="small">Results are computed by Flagsmith (Bayesian). A winner is only named at 95% chance to beat control, with Flagsmith's minimums of 50 users and 5 conversions per variant.</p>
</body>
</html>`;
}
