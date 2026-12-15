import { z } from 'zod';

/**
 * Customer templates are compiled HTML/text with `{{variable}}` placeholders and nothing else:
 * no helpers, no expressions, no includes, no code. Values are inserted as data, never evaluated,
 * so a template or a variable cannot execute anything (this is the answer to template injection).
 * First-party templates may use React Email (packages/templates); customers never do.
 */
export const TEMPLATE_LIMITS = {
  maxSourceBytes: 512 * 1024,
  maxSubjectLength: 998,
  maxVariables: 50,
  maxValueLength: 10_000,
  maxOutputBytes: 1024 * 1024,
} as const;

const VAR_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const PLACEHOLDER = /\{\{\s*([^{}\s]*)\s*\}\}/g;

export const variableSpec = z.object({
  type: z.enum(['string', 'number', 'boolean']).default('string'),
  required: z.boolean().default(false),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
});
export const variablesSchema = z
  .record(z.string().regex(VAR_NAME), variableSpec)
  .refine((v) => Object.keys(v).length <= TEMPLATE_LIMITS.maxVariables, 'too many variables');
export type VariablesSchema = z.infer<typeof variablesSchema>;
export type VariableValues = Record<string, string | number | boolean>;

export class TemplateError extends Error {
  constructor(
    readonly code: 'invalid_template' | 'invalid_variables' | 'output_too_large',
    message: string,
  ) {
    super(message);
  }
}

/** Names used as `{{name}}`. Anything else between braces (`{{{x}}}`, `{{#if}}`, `{{a.b}}`) is rejected. */
export function placeholdersOf(source: string): string[] {
  const names = new Set<string>();
  // Reject triple braces and block/partial/helper syntax outright rather than interpreting them.
  if (/\{\{\{|\}\}\}/.test(source))
    throw new TemplateError('invalid_template', 'raw output ({{{ }}}) is not allowed');
  for (const m of source.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    const inner = m[1]!.trim();
    if (!VAR_NAME.test(inner))
      throw new TemplateError(
        'invalid_template',
        `unsupported placeholder "{{${inner.slice(0, 40)}}}": only {{name}} is allowed`,
      );
    names.add(inner);
  }
  return [...names];
}

export const escapeHtml = (s: string) => s.replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Checks a template against its declared variables at authoring time. */
export function validateTemplateSource(
  parts: { subject: string; html?: string | null; text?: string | null },
  schema: VariablesSchema,
): string[] {
  const total = [parts.subject, parts.html ?? '', parts.text ?? ''];
  if (total.some((s) => Buffer.byteLength(s) > TEMPLATE_LIMITS.maxSourceBytes))
    throw new TemplateError('invalid_template', 'template too large');
  if (!parts.html && !parts.text)
    throw new TemplateError('invalid_template', 'html or text is required');
  const used = new Set(total.flatMap(placeholdersOf));
  const unknown = [...used].filter((n) => !(n in schema));
  if (unknown.length)
    throw new TemplateError('invalid_template', `undeclared variables: ${unknown.join(', ')}`);
  return [...used];
}

/** Applies defaults and checks types and required-ness. Unknown variables are an error (typos should not pass silently). */
export function resolveVariables(schema: VariablesSchema, given: VariableValues): VariableValues {
  const out: VariableValues = {};
  const problems: string[] = [];
  for (const k of Object.keys(given)) if (!(k in schema)) problems.push(`unknown variable "${k}"`);
  for (const [name, spec] of Object.entries(schema)) {
    const v = given[name] ?? spec.default;
    if (v === undefined) {
      if (spec.required) problems.push(`missing required variable "${name}"`);
      continue;
    }
    if (typeof v !== spec.type) {
      problems.push(`variable "${name}" must be a ${spec.type}`);
      continue;
    }
    if (typeof v === 'string' && v.length > TEMPLATE_LIMITS.maxValueLength)
      problems.push(`variable "${name}" is too long`);
    out[name] = v;
  }
  if (problems.length) throw new TemplateError('invalid_variables', problems.join('; '));
  return out;
}

function fill(source: string, vars: VariableValues, escape: (s: string) => string): string {
  // One pass over the source; inserted values are never re-scanned, so a value containing "{{x}}" stays literal.
  return source.replace(PLACEHOLDER, (_, name: string) => {
    const v = vars[name];
    return v === undefined ? '' : escape(String(v));
  });
}

export type RenderedEmail = { subject: string; html?: string; text?: string };

export function renderTemplate(
  t: { subject: string; html?: string | null; text?: string | null },
  schema: VariablesSchema,
  given: VariableValues,
): RenderedEmail {
  const vars = resolveVariables(schema, given);
  // Subject and text are plain text; CR/LF in a value must never reach a header.
  const noNewlines = (s: string) => s.replace(/[\r\n\u0085\u2028\u2029]+/g, ' ');
  const out: RenderedEmail = {
    subject: fill(t.subject, vars, noNewlines).trim(),
    ...(t.html ? { html: fill(t.html, vars, escapeHtml) } : {}),
    ...(t.text ? { text: fill(t.text, vars, (s) => s) } : {}),
  };
  const size =
    Buffer.byteLength(out.subject) +
    Buffer.byteLength(out.html ?? '') +
    Buffer.byteLength(out.text ?? '');
  if (size > TEMPLATE_LIMITS.maxOutputBytes)
    throw new TemplateError('output_too_large', 'rendered message is too large');
  if (!out.subject) throw new TemplateError('invalid_variables', 'rendered subject is empty');
  return out;
}
