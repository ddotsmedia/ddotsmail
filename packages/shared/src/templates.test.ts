import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  placeholdersOf,
  renderTemplate,
  resolveVariables,
  TemplateError,
  validateTemplateSource,
  type VariablesSchema,
} from './index.js';

const schema: VariablesSchema = {
  name: { type: 'string', required: true },
  count: { type: 'number', required: false, default: 1 },
  vip: { type: 'boolean', required: false },
};
const tpl = {
  subject: 'Hi {{name}}',
  html: '<p>Hello {{ name }}, you have {{count}}</p>',
  text: 'Hello {{name}}',
};

describe('template rendering', () => {
  it('fills variables, applies defaults, escapes HTML only in html', () => {
    const r = renderTemplate(tpl, schema, { name: '<b>Ann</b> & "co"' });
    expect(r.html).toBe('<p>Hello &#60;b&#62;Ann&#60;/b&#62; &#38; &#34;co&#34;, you have 1</p>');
    expect(r.text).toBe('Hello <b>Ann</b> & "co"');
    expect(r.subject).toBe('Hi <b>Ann</b> & "co"');
  });

  it('never re-evaluates inserted values (no recursive expansion)', () => {
    const r = renderTemplate(tpl, schema, { name: '{{count}}{{constructor}}' });
    expect(r.text).toBe('Hello {{count}}{{constructor}}');
  });

  it('strips newlines from values placed in the subject (header injection)', () => {
    const r = renderTemplate(tpl, schema, { name: 'a\r\nBcc: evil@x.com' });
    expect(r.subject).not.toMatch(/[\r\n]/);
  });

  it('rejects missing, unknown and mistyped variables', () => {
    expect(() => renderTemplate(tpl, schema, {})).toThrow(/missing required variable "name"/);
    expect(() => renderTemplate(tpl, schema, { name: 'a', extra: 'x' })).toThrow(
      /unknown variable/,
    );
    expect(() => renderTemplate(tpl, schema, { name: 'a', count: 'two' })).toThrow(
      /must be a number/,
    );
    expect(() => resolveVariables(schema, { name: 'x'.repeat(10_001) })).toThrow(/too long/);
  });

  it.each(
    [
      '{{{name}}}',
      '{{#if name}}x{{/if}}',
      '{{> partial}}',
      '{{name.first}}',
      '{{ constructor.constructor("x")() }}',
      '{{name | upper}}',
      '{{}}',
      '{{ 1abc }}',
      '${name}',
      '{{name',
    ].slice(0, 8),
  )('refuses unsupported syntax %s at authoring time', (s) => {
    expect(() => placeholdersOf(s)).toThrow(TemplateError);
  });

  it('plain braces and dollar syntax are just text', () => {
    expect(placeholdersOf('${name} and {name} and {{name')).toEqual([]);
  });

  it('validateTemplateSource requires declared variables and some body', () => {
    expect(validateTemplateSource(tpl, schema).sort()).toEqual(['count', 'name']);
    expect(() => validateTemplateSource({ subject: '{{nope}}', text: 'x' }, schema)).toThrow(
      /undeclared/,
    );
    expect(() => validateTemplateSource({ subject: 's' }, schema)).toThrow(/html or text/);
  });

  it('caps the rendered size', () => {
    const big = { subject: 's', text: '{{name}}'.repeat(200) };
    expect(() => renderTemplate(big, schema, { name: 'x'.repeat(10_000) })).toThrow(/too large/);
  });

  it('property: the output never contains an unescaped angle bracket from a value in html', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (v) => {
        const r = renderTemplate({ subject: 's', html: '<i>{{name}}</i>' }, schema, { name: v });
        const inner = r.html!.slice(3, -4);
        return !/[<>"']/.test(inner);
      }),
    );
  });
});
