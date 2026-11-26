import { describe, expect, it } from 'vitest';
import { templatesFor, wrapLines } from '../../src/features/wrapTemplates';

const byId = (lang: string, id: string) => templatesFor(lang).find((t) => t.id === id)!;

describe('templatesFor', () => {
  it('offers JS, JSX and Python templates per language', () => {
    expect(templatesFor('typescript').map((t) => t.id)).toEqual(['js-client', 'js-server']);
    expect(templatesFor('typescriptreact').map((t) => t.id)).toContain('jsx');
    expect(templatesFor('python').map((t) => t.id)).toEqual(['python']);
    expect(templatesFor('rust')).toEqual([]);
  });
});

describe('wrapLines', () => {
  it('wraps JS at the original indentation and indents the body', () => {
    const text = '    showNewCheckout();\n    track("checkout");';
    expect(wrapLines(text, 'new_checkout', byId('javascript', 'js-client'), '  ')).toBe(
      [
        "    if (flagsmith.hasFeature('new_checkout')) {",
        '      showNewCheckout();',
        '      track("checkout");',
        '    }',
      ].join('\n'),
    );
  });

  it('keeps relative indentation and blank lines', () => {
    const text = 'if (a) {\n  b();\n\n}';
    expect(wrapLines(text, 'k', byId('typescript', 'js-server'), '    ')).toBe(
      ["if (flags.isFeatureEnabled('k')) {", '    if (a) {', '      b();', '', '    }', '}'].join('\n'),
    );
  });

  it('wraps Python with a colon and no closing line', () => {
    const text = '    send_email()\n    log("sent")';
    expect(wrapLines(text, 'email_v2', byId('python', 'python'), '    ')).toBe(
      ['    if flags.is_feature_enabled("email_v2"):', '        send_email()', '        log("sent")'].join('\n'),
    );
  });

  it('wraps JSX in a conditional fragment', () => {
    const text = '      <NewBanner />\n      <Promo />';
    expect(wrapLines(text, 'promo', byId('typescriptreact', 'jsx'), '  ')).toBe(
      [
        "      {flagsmith.hasFeature('promo') && (",
        '        <>',
        '          <NewBanner />',
        '          <Promo />',
        '        </>',
        '      )}',
      ].join('\n'),
    );
  });

  it('uses the requested line ending and handles tabs', () => {
    const text = '\tdoThing();\r\n\tdoOther();';
    expect(wrapLines(text, 'k', byId('javascript', 'js-client'), '\t', '\r\n')).toBe(
      "\tif (flagsmith.hasFeature('k')) {\r\n\t\tdoThing();\r\n\t\tdoOther();\r\n\t}",
    );
  });

  it('handles lines indented less than the first line', () => {
    const text = '    a();\n  b();';
    expect(wrapLines(text, 'k', byId('javascript', 'js-client'), '  ')).toBe(
      ["    if (flagsmith.hasFeature('k')) {", '      a();', '      b();', '    }'].join('\n'),
    );
  });
});
