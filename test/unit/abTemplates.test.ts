import { describe, expect, it } from 'vitest';
import { compilePatterns } from '../../src/detect/patterns';
import { scanText } from '../../src/detect/scan';
import { abTemplatesFor, wrapAb } from '../../src/features/abTemplates';

const t = (lang: string, id: string) => abTemplatesFor(lang).find((x) => x.id === id)!;

describe('wrapAb', () => {
  it('JS: variant first, control in else, at the original indentation', () => {
    const out = wrapAb('    pay();\n    track();', '    payV2();', 'checkout_v2', 'variant_b', t('typescript', 'ab-js-client'), '  ');
    expect(out).toBe(
      [
        "    if (flagsmith.getExperimentFlag('checkout_v2')?.value === 'variant_b') {",
        '      payV2();',
        '    } else {',
        '      pay();',
        '      track();',
        '    }',
      ].join('\n'),
    );
  });

  it('JS: without a second selection, B starts as a commented copy of A', () => {
    const out = wrapAb('  pay();', undefined, 'k', 'green', t('javascript', 'ab-js-client'), '  ');
    expect(out).toBe(
      [
        "  if (flagsmith.getExperimentFlag('k')?.value === 'green') {",
        '    // Variant "green": edit this copy',
        '    pay();',
        '  } else {',
        '    pay();',
        '  }',
      ].join('\n'),
    );
  });

  it('Python: if / else with the experiment call', () => {
    const out = wrapAb('    pay()', '    pay_v2()', 'k', 'v', t('python', 'ab-python'), '    ');
    expect(out).toBe(
      [
        '    if flagsmith.get_experiment_flag("k", identifier=user_id).value == "v":',
        '        pay_v2()',
        '    else:',
        '        pay()',
      ].join('\n'),
    );
  });

  it('JSX: a ternary with fragments', () => {
    const out = wrapAb('<Old />', '<New />', 'k', 'v', t('typescriptreact', 'ab-jsx'), '  ');
    expect(out).toBe(
      [
        "{flagsmith.getExperimentFlag('k')?.value === 'v' ? (",
        '  <>',
        '    <New />',
        '  </>',
        ') : (',
        '  <>',
        '    <Old />',
        '  </>',
        ')}',
      ].join('\n'),
    );
  });

  it('keeps CRLF and blank lines', () => {
    const out = wrapAb('a();\r\n\r\nb();', 'c();', 'k', 'v', t('javascript', 'ab-js-server'), '\t', '\r\n');
    expect(out.split('\r\n')).toEqual([
      "if ((await flagsmith.getExperimentFlag('k', userId)).value === 'v') {",
      '\tc();',
      '} else {',
      '\ta();',
      '',
      '\tb();',
      '}',
    ]);
  });

  it('writes checks that FlagLens itself detects as flag references', () => {
    const { patterns } = compilePatterns(true, []);
    for (const [lang, id] of [
      ['javascript', 'ab-js-client'],
      ['javascript', 'ab-js-server'],
      ['typescriptreact', 'ab-jsx'],
      ['python', 'ab-python'],
    ] as const) {
      const keys = scanText(wrapAb('x();', 'y();', 'my_test', 'v', t(lang, id), '  '), patterns).map((r) => r.key);
      expect(keys).toEqual(['my_test']);
    }
  });

  it('offers templates per language', () => {
    expect(abTemplatesFor('typescriptreact')[0].id).toBe('ab-jsx');
    expect(abTemplatesFor('go')).toEqual([]);
  });
});
