import { describe, expect, it } from 'vitest';
import { abTemplatesFor, wrapAb } from '../../src/features/abTemplates';
import { templatesFor, wrapLines } from '../../src/features/wrapTemplates';
import { cleanUpAt, matchBracket, type CleanupLanguage, type KeepSide } from '../../src/lifecycle/cleanup';

/** Runs a cleanup on the first occurrence of `key` and returns the new text (or the refusal). */
function clean(text: string, key: string, keep: KeepSide, lang: CleanupLanguage): string {
  // Point inside the quoted key itself, not at an earlier occurrence of the same letters.
  const at = ["'", '"', '`'].map((q) => text.indexOf(`${q}${key}${q}`)).filter((i) => i >= 0);
  if (!at.length) throw new Error(`no quoted ${key} in test text`);
  const offset = Math.min(...at) + 1;
  const result = cleanUpAt(text, offset, key, keep, lang);
  if (!result.ok) return `REFUSED: ${result.reason}`;
  return text.slice(0, result.start) + result.replacement + text.slice(result.end);
}

const tpl = (lang: string, id: string) => templatesFor(lang).find((t) => t.id === id)!;

describe('matchBracket', () => {
  it('skips strings, template literals and comments', () => {
    const text = "f(a, ')', \"(\", `${g(')')}`, /* ) */ b) // )";
    expect(matchBracket(text, 1)).toBe(text.lastIndexOf(')', text.indexOf('//')));
  });
  it('returns -1 when unbalanced', () => {
    expect(matchBracket('f(a, (b)', 1)).toBe(-1);
  });
});

describe('cleanUpAt: round trips with the Wrap templates', () => {
  const body = ['    showNewCheckout();', '    if (cart.empty) {', '      return;', '    }', '', '    track("x");'].join('\n');

  for (const [lang, id, cleanLang] of [
    ['javascript', 'js-client', 'brace'],
    ['typescript', 'js-server', 'brace'],
    ['javascriptreact', 'jsx', 'jsx'],
  ] as const) {
    it(`${id}: keeping "on" restores the original code`, () => {
      const file = `function f() {\n${wrapLines(body, 'new_checkout', tpl(lang, id), '  ')}\n}\n`;
      expect(clean(file, 'new_checkout', 'on', cleanLang)).toBe(`function f() {\n${body}\n}\n`);
    });
    it(`${id}: keeping "off" removes the block entirely`, () => {
      const file = `function f() {\n  before();\n${wrapLines(body, 'new_checkout', tpl(lang, id), '  ')}\n  after();\n}\n`;
      expect(clean(file, 'new_checkout', 'off', cleanLang)).toBe('function f() {\n  before();\n  after();\n}\n');
    });
  }

  it('python: keeping "on" restores the original code', () => {
    const py = '    show_new_checkout()\n    if cart:\n        pay()\n    track("x")';
    const file = `def f():\n${wrapLines(py, 'new_checkout', tpl('python', 'python'), '    ')}\n    done()\n`;
    expect(clean(file, 'new_checkout', 'on', 'python')).toBe(`def f():\n${py}\n    done()\n`);
  });

  it('python: keeping "off" removes the block', () => {
    const file = 'def f():\n    if flags.is_feature_enabled("x"):\n        new()\n    done()\n';
    expect(clean(file, 'x', 'off', 'python')).toBe('def f():\n    done()\n');
  });

  it('keeps CRLF line endings', () => {
    const file = "a();\r\nif (flags.isFeatureEnabled('k')) {\r\n  b();\r\n}\r\nc();\r\n";
    expect(clean(file, 'k', 'on', 'brace')).toBe('a();\r\nb();\r\nc();\r\n');
  });
});

describe('cleanUpAt: if / else', () => {
  const file = [
    '  if (flags.isFeatureEnabled("new_checkout")) {',
    '    newCheckout();',
    '  } else {',
    '    oldCheckout();',
    '  }',
    '',
  ].join('\n');

  it('keeps the if body when "on"', () => {
    expect(clean(file, 'new_checkout', 'on', 'brace')).toBe('  newCheckout();\n');
  });
  it('keeps the else body when "off"', () => {
    expect(clean(file, 'new_checkout', 'off', 'brace')).toBe('  oldCheckout();\n');
  });
  it('flips for a negated check', () => {
    const negated = file.replace('(flags.', '(!flags.');
    expect(clean(negated, 'new_checkout', 'on', 'brace')).toBe('  oldCheckout();\n');
  });
  it('handles a single-line body', () => {
    expect(clean("if (flagsmith.hasFeature('k')) { go(); }\n", 'k', 'on', 'brace')).toBe('go();\n');
  });
  it('handles Python else and `not`', () => {
    const py = 'if not flags.is_feature_enabled("k"):\n    old()\nelse:\n    new()\nrest()\n';
    expect(clean(py, 'k', 'on', 'python')).toBe('new()\nrest()\n');
    expect(clean(py, 'k', 'off', 'python')).toBe('old()\nrest()\n');
  });
  it('keeps a column-0 comment inside a Python block', () => {
    const py = [
      'def f():',
      '    if flags.is_feature_enabled("k"):',
      '        a()',
      '# note',
      '        b()',
      '    else:',
      '        c()',
      '    done()',
      '',
    ].join('\n');
    expect(clean(py, 'k', 'on', 'python')).toBe(['def f():', '    a()', '# note', '    b()', '    done()', ''].join('\n'));
    expect(clean(py, 'k', 'off', 'python')).toBe(['def f():', '    c()', '    done()', ''].join('\n'));
  });
  it('refuses Python blocks with triple-quoted strings', () => {
    const py = ['if flags.is_feature_enabled("k"):', '    x = """', 'multi', '"""', 'rest()', ''].join('\n');
    expect(clean(py, 'k', 'on', 'python')).toMatch(/triple-quoted/);
  });
  it('drops a lone `pass`', () => {
    expect(clean('if flags.is_feature_enabled("k"):\n    pass\nnext()\n', 'k', 'on', 'python')).toBe('next()\n');
  });
  it('works for the file\'s last statement without a trailing newline', () => {
    expect(clean("x();\nif (flags.isFeatureEnabled('k')) {\n  y();\n}", 'k', 'on', 'brace')).toBe('x();\ny();');
  });
});

describe('cleanUpAt: refuses shapes it cannot handle safely', () => {
  const refuses = (text: string, key: string, lang: CleanupLanguage = 'brace', why?: RegExp) => {
    const out = clean(text, key, 'on', lang);
    expect(out).toMatch(/^REFUSED/);
    if (why) expect(out).toMatch(why);
  };

  it('combined conditions', () =>
    refuses("if (flags.isFeatureEnabled('k') && user.admin) {\n  a();\n}\n", 'k', 'brace', /more than check/));
  it('else-if chains', () =>
    refuses("if (flags.isFeatureEnabled('k')) {\n  a();\n} else if (b) {\n  c();\n}\n", 'k', 'brace', /else-if/));
  it('a check that is part of an else-if', () =>
    refuses("if (a) {\n} else if (flags.isFeatureEnabled('k')) {\n  b();\n}\n", 'k', 'brace', /else-if/));
  it('value reads, not boolean checks', () => refuses("const v = flags.getFeatureValue('k');\n", 'k'));
  it('code on the closing brace line', () =>
    refuses("if (flags.isFeatureEnabled('k')) {\n  a();\n} b();\n", 'k', 'brace', /same line/));
  it('an if without braces', () => refuses("if (flags.isFeatureEnabled('k')) a();\n", 'k', 'brace', /no \{/));
  it('python elif', () =>
    refuses('if flags.is_feature_enabled("k"):\n    a()\nelif b:\n    c()\n', 'k', 'python', /elif/));
  it('python combined condition', () =>
    refuses('if flags.is_feature_enabled("k") and x:\n    a()\n', 'k', 'python', /more than check/));
  it('a different key in the condition', () =>
    refuses(
      "if (flags.isFeatureEnabled('other') || flags.isFeatureEnabled('k')) {\n  a();\n}\n",
      'k',
      'brace',
      /more than check/,
    ));
});

describe('cleanUpAt: A/B value checks (round trips with Wrap as A/B Test)', () => {
  const abT = (lang: string, id: string) => abTemplatesFor(lang).find((t) => t.id === id)!;
  const keepValue = (text: string, key: string, value: string, lang: CleanupLanguage) => clean(text, key, { value }, lang);

  const control = ['    pay();', '    track("x");'].join('\n');
  const variant = ['    payV2();'].join('\n');
  for (const [lang, id, cleanLang] of [
    ['javascript', 'ab-js-client', 'brace'],
    ['typescript', 'ab-js-server', 'brace'],
    ['typescriptreact', 'ab-jsx', 'jsx'],
  ] as const) {
    const file = `function f() {\n${wrapAb(control, variant, 'btn_test', 'green', abT(lang, id), '  ')}\n}\n`;
    it(`${id}: keeping the variant leaves version B`, () => {
      expect(keepValue(file, 'btn_test', 'green', cleanLang)).toBe(`function f() {\n${variant}\n}\n`);
    });
    it(`${id}: keeping the control leaves version A`, () => {
      expect(keepValue(file, 'btn_test', 'control', cleanLang)).toBe(`function f() {\n${control}\n}\n`);
    });
  }

  it('ab-python: keeps the chosen version', () => {
    const file = `def f():\n${wrapAb('    pay()', '    pay_v2()', 'btn_test', 'green', abT('python', 'ab-python'), '    ')}\n    done()\n`;
    expect(keepValue(file, 'btn_test', 'green', 'python')).toBe('def f():\n    pay_v2()\n    done()\n');
    expect(keepValue(file, 'btn_test', 'blue', 'python')).toBe('def f():\n    pay()\n    done()\n');
  });

  it('handles plain getFeatureValue / getValue comparisons and !==', () => {
    const file = "if (flags.getFeatureValue('color') !== 'green') {\n  old();\n} else {\n  shiny();\n}\n";
    expect(keepValue(file, 'color', 'green', 'brace')).toBe('shiny();\n');
    expect(keepValue(file, 'color', 'blue', 'brace')).toBe('old();\n');
    expect(keepValue("if (flagsmith.getValue('c') == \"x\") {\n  a();\n}\n", 'c', 'y', 'brace')).toBe('');
  });

  it('asks for the right kind of choice', () => {
    expect(clean("if (flags.getFeatureValue('c') === 'v') {\n  a();\n}\n", 'c', 'on', 'brace')).toMatch(/A\/B check/);
    expect(clean("if (flags.isFeatureEnabled('c')) {\n  a();\n}\n", 'c', { value: 'v' }, 'brace')).toMatch(/on\/off check/);
  });

  it('refuses value checks combined with other conditions', () => {
    expect(clean("if (flags.getFeatureValue('c') === 'v' && x) {\n  a();\n}\n", 'c', { value: 'v' }, 'brace')).toMatch(
      /more than check/,
    );
  });
});
