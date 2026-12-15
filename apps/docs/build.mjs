// Builds the static docs site: content/*.md plus an API reference generated from docs/openapi.json.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { marked } from 'marked';

const here = new URL('./', import.meta.url);
const outDir = new URL(process.env.DOCS_OUT ? `file://${process.env.DOCS_OUT}/` : './dist/', here);
const spec = JSON.parse(readFileSync(new URL('../../docs/openapi.json', here), 'utf8'));

const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const snake = (s) =>
  s
    .replace(/([A-Z])/g, '_$1')
    .toLowerCase()
    .replace(/^(from|in|is|import)$/, '$1_');

const NAV = [
  ['index', 'Overview'],
  ['quickstart', 'Quickstart'],
  ['authentication', 'Authentication'],
  ['sending', 'Sending email'],
  ['domains', 'Domains'],
  ['smtp', 'SMTP'],
  ['webhooks', 'Webhooks'],
  ['errors', 'Errors and limits'],
  ['sdks', 'SDKs'],
  ['reference', 'API reference'],
];

const page = (slug, title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · DdotsMail docs</title>
<style>
body{font:16px/1.6 system-ui,sans-serif;margin:0;display:flex;color:#1b1f24}
nav{width:15rem;padding:1.5rem;border-right:1px solid #e3e6ea;min-height:100vh;box-sizing:border-box}
nav a{display:block;padding:.25rem 0;color:#44505c;text-decoration:none}nav a.on{color:#0b5fff;font-weight:600}
main{max-width:52rem;padding:1.5rem 2.5rem}
pre{background:#f5f7fa;padding:1rem;overflow:auto;border-radius:6px}code{font:14px ui-monospace,monospace}
table{border-collapse:collapse}td,th{border:1px solid #e3e6ea;padding:.35rem .6rem;text-align:left}
.op{border-top:1px solid #e3e6ea;margin-top:2rem}.m{font:600 12px ui-monospace,monospace;padding:.1rem .4rem;border-radius:4px;background:#e8efff}
</style></head><body>
<nav><strong>DdotsMail docs</strong>${NAV.map(([s, t]) => `<a href="${s}.html"${s === slug ? ' class="on"' : ''}>${esc(t)}</a>`).join('')}</nav>
<main>${body}</main></body></html>
`;

function samples(path, method, op) {
  const url = `$DDOTMAIL_URL/v1${path.replace(/\{(\w+)\}/g, '<$1>')}`;
  const body = op.requestBody ? ' -d \'{ ... }\' -H "Content-Type: application/json"' : '';
  const curl = `curl -X ${method.toUpperCase()} "${url}" -H "Authorization: Bearer $DDOTMAIL_KEY"${body}`;
  const args = [
    ...(op.parameters ?? []).filter((p) => p.in === 'path').map((p) => `"<${p.name}>"`),
    ...(op.requestBody ? ['{ ... }'] : []),
  ];
  const node = op.operationId;
  const py = `mail.${snake(op.operationId)}(${args.map((a) => (a === '{ ... }' ? '{...}' : a)).join(', ')})`;
  const php = `$mail->${op.operationId}(${args.map((a) => (a === '{ ... }' ? '[...]' : a)).join(', ')});`;
  return { curl, py, php, node };
}

function reference() {
  const parts = [
    `<h1>API reference</h1><p>Base URL: <code>$DDOTMAIL_URL/v1</code>. All requests need <code>Authorization: Bearer &lt;key&gt;</code>. Responses are wrapped as <code>{ "data": ... }</code>. The machine-readable document is <a href="openapi.json">openapi.json</a>.</p>`,
  ];
  const ops = [];
  for (const [path, item] of Object.entries(spec.paths))
    for (const [method, op] of Object.entries(item)) ops.push({ path, method, op });
  ops.sort((a, b) =>
    a.op.tags[0] + a.path + a.method < b.op.tags[0] + b.path + b.method ? -1 : 1,
  );
  let tag = '';
  for (const { path, method, op } of ops) {
    if (op.tags[0] !== tag) parts.push(`<h2>${esc((tag = op.tags[0]))}</h2>`);
    const scope = op.security?.[0]?.bearerAuth?.[0];
    const s = samples(path, method, op);
    parts.push(
      `<section class="op" id="${esc(op.operationId)}"><h3><span class="m">${method.toUpperCase()}</span> <code>/v1${esc(path)}</code></h3>`,
      `<p>${esc(op.summary)}${scope ? ` Needs scope <code>${esc(scope)}</code>.` : ''}</p>`,
    );
    const params = op.parameters ?? [];
    if (params.length)
      parts.push(
        `<table><tr><th>Parameter</th><th>In</th><th>Notes</th></tr>${params.map((p) => `<tr><td><code>${esc(p.name)}</code></td><td>${p.in}</td><td>${esc(p.description ?? (p.required ? 'required' : ''))}</td></tr>`).join('')}</table>`,
      );
    if (op.requestBody)
      parts.push(
        `<p>Request body (JSON Schema):</p><pre><code>${esc(JSON.stringify(op.requestBody.content['application/json'].schema, null, 2))}</code></pre>`,
      );
    parts.push(
      `<p>Examples:</p><pre><code>${esc(s.curl)}\n\n# Node.js\nawait mail.…  // see the SDK page: ${esc(s.node)}\n\n# Python\n${esc(s.py)}\n\n# PHP\n${esc(s.php)}</code></pre></section>`,
    );
  }
  return parts.join('\n');
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const [slug, title] of NAV) {
  const body =
    slug === 'reference'
      ? reference()
      : marked.parse(readFileSync(new URL(`content/${slug}.md`, here), 'utf8'), { async: false });
  writeFileSync(new URL(`${slug}.html`, outDir), page(slug, title, body));
}
copyFileSync(new URL('../../docs/openapi.json', here), new URL('openapi.json', outDir));
const unlisted = readdirSync(new URL('content/', here)).filter(
  (f) => !NAV.some(([s]) => `${s}.md` === f),
);
if (unlisted.length) throw new Error(`content files missing from NAV: ${unlisted.join(', ')}`);
console.log(`docs built: ${NAV.length} pages, ${Object.keys(spec.paths).length} paths`);
