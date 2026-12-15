#!/usr/bin/env node
// Generates the Python and PHP operation classes from docs/openapi.json.
// Usage: node scripts/gen-sdks.mjs [--check]   (--check fails if the committed files are stale)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const spec = JSON.parse(readFileSync(new URL('docs/openapi.json', root), 'utf8'));
const check = process.argv.includes('--check');

const PY_KEYWORDS = new Set([
  'from',
  'import',
  'class',
  'in',
  'is',
  'not',
  'and',
  'or',
  'def',
  'global',
  'pass',
  'with',
  'as',
  'if',
  'del',
]);
const snake = (s) => {
  const v = s.replace(/([A-Z])/g, '_$1').toLowerCase();
  return PY_KEYWORDS.has(v) ? `${v}_` : v;
};
const ops = [];
for (const [path, item] of Object.entries(spec.paths))
  for (const [method, op] of Object.entries(item)) {
    const params = op.parameters ?? [];
    ops.push({
      id: op.operationId,
      summary: op.summary,
      method: method.toUpperCase(),
      path,
      pathParams: params.filter((p) => p.in === 'path').map((p) => p.name),
      queryParams: params.filter((p) => p.in === 'query').map((p) => p.name),
      hasBody: !!op.requestBody,
      retrySafe: !!op['x-retry-safe'],
      idem: !!op['x-idempotency-key'],
    });
  }
ops.sort((a, b) => (a.id < b.id ? -1 : 1));

const HEADER = 'Generated from docs/openapi.json by scripts/gen-sdks.mjs. Do not edit.';

function python() {
  const out = [
    `"""${HEADER}"""`,
    'import uuid',
    '',
    'from ._runtime import Runtime',
    '',
    '',
    'class Operations(Runtime):',
  ];
  for (const o of ops) {
    const pp = o.pathParams.map(snake);
    const args = ['self', ...pp, ...(o.hasBody ? ['body'] : [])];
    const kw = [
      ...o.queryParams.map((q) => `${snake(q)}=None`),
      ...(o.idem ? ['idempotency_key=None'] : []),
    ];
    const sig = kw.length ? `${args.join(', ')}, *, ${kw.join(', ')}` : args.join(', ');
    const path = o.path.replace(/\{([A-Za-z]+)\}/g, (_, n) => `{self._p(${snake(n)})}`);
    out.push(`    def ${snake(o.id)}(${sig}):`, `        """${o.summary}"""`);
    if (o.queryParams.length)
      out.push(`        query = {${o.queryParams.map((q) => `"${q}": ${snake(q)}`).join(', ')}}`);
    if (o.idem)
      out.push('        headers = {"idempotency-key": idempotency_key or str(uuid.uuid4())}');
    out.push(
      '        return self._request(',
      `            "${o.method}",`,
      `            ${path.includes('{') ? 'f' : ''}"${path}",`,
      ...(o.queryParams.length ? ['            query=query,'] : []),
      ...(o.hasBody ? ['            body=body,'] : []),
      ...(o.idem ? ['            headers=headers,'] : []),
      `            retry_safe=${o.retrySafe || o.idem ? 'True' : 'False'},`,
      '        )',
      '',
    );
  }
  return out.join('\n').replace(/\n+$/, '\n');
}

function php() {
  const out = [
    '<?php',
    `// ${HEADER}`,
    'declare(strict_types=1);',
    '',
    'namespace DdotMail;',
    '',
    'abstract class Operations extends Runtime',
    '{',
  ];
  for (const o of ops) {
    const args = [
      ...o.pathParams.map((p) => `string|int $${p}`),
      ...(o.hasBody ? ['array $body'] : []),
      ...(o.queryParams.length ? ['array $query = []'] : []),
      ...(o.idem ? ['?string $idempotencyKey = null'] : []),
    ];
    const path = o.path.replace(/\{([A-Za-z]+)\}/g, (_, n) => `{$this->p($${n})}`);
    out.push(
      '    /** ' + o.summary + ' */',
      `    public function ${o.id}(${args.join(', ')}): array`,
      '    {',
    );
    out.push(
      `        return $this->request('${o.method}', "${path}", ${o.queryParams.length ? '$query' : '[]'}, ${o.hasBody ? '$body' : 'null'}, ${
        o.idem ? "['idempotency-key' => $idempotencyKey ?? self::uuid()]" : '[]'
      }, ${o.retrySafe || o.idem ? 'true' : 'false'});`,
      '    }',
      '',
    );
  }
  out[out.length - 1] = '}';
  return out.join('\n') + '\n';
}

const files = [
  ['sdks/python/ddotmail/_operations.py', python()],
  ['sdks/php/src/Operations.php', php()],
];
let stale = false;
for (const [rel, text] of files) {
  const url = new URL(rel, root);
  if (check) {
    if (!existsSync(url) || readFileSync(url, 'utf8') !== text) {
      console.error(`stale: ${rel}`);
      stale = true;
    }
  } else writeFileSync(url, text);
}
if (stale) process.exit(1);
console.log(
  check ? 'sdks up to date' : `generated ${files.length} files, ${ops.length} operations`,
);
