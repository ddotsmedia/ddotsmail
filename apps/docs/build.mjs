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

// Canonical address of the docs: served under the main domain at /docs (docs.<domain> serves the same files).
const SITE = (process.env.DOCS_SITE_URL || 'https://ddotsmail.com/docs').replace(/\/$/, '');
const ROOT = SITE.replace(/\/docs$/, '');

// [slug, title, meta description]. The reference description is fixed; others fall back to the first paragraph.
const NAV = [
  [
    'index',
    'Overview',
    'Documentation for DdotsMail, the transactional email API and SMTP relay: quickstart, sending, domains, webhooks, SDKs and the full API reference.',
  ],
  [
    'quickstart',
    'Quickstart',
    'Send your first transactional email with DdotsMail in five minutes: create a project, get an API key and call POST /v1/emails.',
  ],
  [
    'authentication',
    'Authentication',
    'How to authenticate DdotsMail API requests with API keys sent as bearer tokens.',
  ],
  [
    'sending',
    'Sending email',
    'Send email with POST /v1/emails: fields, templates, idempotency keys, scheduling and the 202 response.',
  ],
  [
    'verification',
    'Email verification',
    'Verify your users’ email addresses with DdotsMail: start, verify and resend endpoints, codes and links, expiry, attempt limits and rate limits.',
  ],
  [
    'domains',
    'Domains',
    'Verify a sending domain with DdotsMail: the SPF, DKIM and return-path DNS records to add and how re-checks work.',
  ],
  [
    'smtp',
    'SMTP',
    'Send through the DdotsMail SMTP relay: host, ports 587 (STARTTLS) and 465 (TLS) and credentials.',
  ],
  [
    'webhooks',
    'Webhooks',
    'Receive DdotsMail delivery events with signed webhooks: event types, payloads, signature checks and retries.',
  ],
  [
    'errors',
    'Errors and limits',
    'DdotsMail API errors (application/problem+json), rate limits, quotas and which requests are safe to retry.',
  ],
  [
    'sdks',
    'SDKs',
    'Official DdotsMail clients for Node.js, Python and PHP, with install steps and examples.',
  ],
  [
    'reference',
    'API reference',
    'Every DdotsMail API endpoint with parameters, request schemas and examples in curl, Node.js, Python and PHP.',
  ],
];

/** First paragraph of a page as plain text, for the meta description. */
function describe(body) {
  const m = body.match(/<p>([\s\S]*?)<\/p>/);
  const text = (m ? m[1] : '')
    .replace(/<[^>]+>/g, '')
    .replace(
      /&[a-z#0-9]+;/gi,
      (e) => ({ '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' })[e] ?? ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 160 ? `${text.slice(0, 157).replace(/\s+\S*$/, '')}…` : text;
}

const ld = (slug, title, description) =>
  JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        headline: title,
        description,
        url: `${SITE}/${slug}.html`,
        inLanguage: 'en',
        isPartOf: { '@type': 'WebSite', name: 'DdotsMail', url: ROOT },
        publisher: { '@type': 'Organization', name: 'Ddotsmedia', url: ROOT },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ROOT },
          { '@type': 'ListItem', position: 2, name: 'Docs', item: `${SITE}/index.html` },
          ...(slug === 'index'
            ? []
            : [{ '@type': 'ListItem', position: 3, name: title, item: `${SITE}/${slug}.html` }]),
        ],
      },
    ],
  }).replace(/</g, '\\u003c');

const page = (slug, title, body, description) => {
  const full =
    slug === 'index'
      ? 'DdotsMail documentation: transactional email API and SMTP'
      : `${title} · DdotsMail docs`;
  const url = `${SITE}/${slug}.html`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
<link rel="icon" href="${esc(ROOT)}/favicon.ico" sizes="any">
<meta property="og:type" content="article"><meta property="og:site_name" content="DdotsMail">
<meta property="og:title" content="${esc(full)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(ROOT)}/opengraph-image">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${esc(ROOT)}/opengraph-image">
<script type="application/ld+json">${ld(slug, title, description)}</script>
<style>
body{font:16px/1.6 system-ui,sans-serif;margin:0;display:flex;color:#1b1f24}
nav{width:15rem;padding:1.5rem;border-right:1px solid #e3e6ea;min-height:100vh;box-sizing:border-box}
nav a{display:block;padding:.25rem 0;color:#44505c;text-decoration:none}nav a.on{color:#0b5fff;font-weight:600}
main{max-width:52rem;padding:1.5rem 2.5rem}
pre{background:#f5f7fa;padding:1rem;overflow:auto;border-radius:6px}code{font:14px ui-monospace,monospace}
table{border-collapse:collapse}td,th{border:1px solid #e3e6ea;padding:.35rem .6rem;text-align:left}
.op{border-top:1px solid #e3e6ea;margin-top:2rem}.m{font:600 12px ui-monospace,monospace;padding:.1rem .4rem;border-radius:4px;background:#e8efff}
.skip{position:absolute;left:1rem;top:-100px;background:#1b1f24;color:#fff;padding:.5rem 1rem;border-radius:6px}.skip:focus{top:.75rem}
nav .cta{margin-top:1rem;background:#0b5fff;color:#fff;text-align:center;border-radius:6px;padding:.4rem .6rem}nav .cta:hover{background:#0847c4}
pre{position:relative}.copy{position:absolute;top:.4rem;right:.4rem;font:12px system-ui,sans-serif;border:1px solid #c9ced4;background:#fff;border-radius:4px;padding:.15rem .5rem;cursor:pointer}
a:focus-visible{outline:2px solid #0b5fff;outline-offset:2px}
</style></head><body>
<a class="skip" href="#content">Skip to content</a>
<nav aria-label="Documentation"><a href="${esc(ROOT)}/"><strong>DdotsMail</strong></a><strong>Docs</strong>${NAV.map(([s, t]) => `<a href="${s}.html"${s === slug ? ' class="on" aria-current="page"' : ''}>${esc(t)}</a>`).join('')}<a href="${esc(ROOT)}/sign-in?mode=sign-up" class="cta">Create free account</a><a href="${esc(ROOT)}/changelog">Changelog</a><a href="${esc(ROOT)}/status">Status</a></nav>
<main id="content">${body}</main>
<script>document.querySelectorAll('pre').forEach(function(p){var b=document.createElement('button');b.className='copy';b.type='button';b.textContent='Copy';b.onclick=function(){navigator.clipboard.writeText(p.innerText.replace(/Copy$/,'').trim()).then(function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy'},1500)})};p.appendChild(b)})</script></body></html>
`;
};

/** A small example value for a JSON Schema node, so the reference shows real request bodies. */
function exampleOf(schema, name = '') {
  if (!schema || typeof schema !== 'object') return null;
  if (schema.example !== undefined) return schema.example;
  if (schema.enum) return schema.enum[0];
  if (schema.default !== undefined) return schema.default;
  if (schema.anyOf || schema.oneOf) return exampleOf((schema.anyOf ?? schema.oneOf)[0], name);
  if (schema.type === 'array') return [exampleOf(schema.items, name)];
  if (schema.type === 'integer' || schema.type === 'number') return schema.minimum ?? 1;
  if (schema.type === 'boolean') return true;
  if (schema.type === 'object' || schema.properties) {
    const out = {};
    for (const k of schema.required ?? []) out[k] = exampleOf(schema.properties?.[k], k);
    return out;
  }
  if (schema.format === 'email') return 'you@example.com';
  if (schema.format === 'date-time') return '2026-12-20T09:00:00Z';
  if (schema.format === 'uuid') return '00000000-0000-4000-8000-000000000000';
  if (name === 'from') return 'Acme <hello@acme.dev>';
  if (name === 'subject') return 'Hello';
  if (name === 'name') return 'acme.dev';
  return 'string';
}

/** PHP literal for a JSON value (arrays use short syntax). */
function phpOf(v) {
  if (Array.isArray(v)) return `[${v.map(phpOf).join(', ')}]`;
  if (v && typeof v === 'object')
    return `[${Object.entries(v)
      .map(([k, x]) => `'${k}' => ${phpOf(x)}`)
      .join(', ')}]`;
  return typeof v === 'string' ? `'${v.replace(/'/g, "\\'")}'` : String(v);
}

// Node.js SDK call for each operation (null: not in the SDK yet, use the REST example).
const NODE = {
  sendEmail: (b) => `await mail.emails.send(${b});`,
  listEmails: () => 'await mail.emails.list({ limit: 20 });',
  getEmail: () => 'await mail.emails.get(id);',
  listEmailEvents: () => 'await mail.emails.events(id);',
  startVerification: () =>
    "await mail.verifications.start({ from: 'Acme <hello@acme.dev>', to: 'user@example.com' });",
  verifyVerification: () => 'await mail.verifications.verify({ id, code });',
  resendVerification: () => 'await mail.verifications.resend(id);',
  listDomains: () => 'await mail.domains.list();',
  createDomain: () => "await mail.domains.create('acme.dev');",
  getDomain: () => 'await mail.domains.get(id);',
  verifyDomain: () => 'await mail.domains.verify(id);',
  deleteDomain: () => 'await mail.domains.remove(id);',
  listTemplates: () => 'await mail.templates.list();',
  createTemplate: () => null,
  getTemplate: () => 'await mail.templates.get(id);',
  deleteTemplate: () => 'await mail.templates.remove(id);',
  createTemplateVersion: () => null,
  publishTemplateVersion: () => 'await mail.templates.publish(id, version);',
  renderTemplateVersion: () => null,
  getUsage: () => 'await mail.usage.get();',
  whoami: () => 'await mail.whoami();',
};

function samples(path, method, op) {
  const url = `https://api.ddotsmail.com/v1${path.replace(/\{(\w+)\}/g, '<$1>')}`;
  const schema = op.requestBody?.content?.['application/json']?.schema;
  const example =
    op.operationId === 'sendEmail'
      ? {
          from: 'Acme <hello@acme.dev>',
          to: ['you@example.com'],
          subject: 'Hello',
          text: 'It works.',
        }
      : schema
        ? exampleOf(schema)
        : null;
  const json = example ? JSON.stringify(example) : null;
  const body = json ? ` -H "Content-Type: application/json" -d '${json}'` : '';
  const curl = `curl -X ${method.toUpperCase()} "${url}" -H "Authorization: Bearer $DDOTMAIL_KEY"${body}`;
  const pathArgs = (op.parameters ?? []).filter((p) => p.in === 'path').map((p) => `"<${p.name}>"`);
  const pretty = example ? JSON.stringify(example, null, 2) : null;
  const nodeFn = NODE[op.operationId];
  const node = nodeFn
    ? nodeFn(pretty ?? '')
    : '// Not in the Node.js SDK yet: use the REST request above.';
  const pyArgs = [...pathArgs, ...(example ? [JSON.stringify(example)] : [])].join(', ');
  const py = `mail.${snake(op.operationId)}(${pyArgs})`;
  const phpBody = example ? phpOf(example) : '';
  const php = `$mail->${op.operationId}(${[...pathArgs, ...(example ? [phpBody] : [])].join(', ')});`;
  return { curl, py, php, node };
}

function reference() {
  const parts = [
    `<h1>API reference</h1><p>Base URL: <code>https://api.ddotsmail.com/v1</code>. All requests need <code>Authorization: Bearer &lt;key&gt;</code>. Responses are wrapped as <code>{ "data": ... }</code>. The machine-readable document is <a href="openapi.json">openapi.json</a>.</p>`,
  ];
  const ops = [];
  for (const [path, item] of Object.entries(spec.paths))
    for (const [method, op] of Object.entries(item)) ops.push({ path, method, op });
  // Group by tag, then follow the workflow: create, verify, list, get, delete.
  const rank = (id) =>
    [
      'send',
      'create',
      'add',
      'verify',
      'publish',
      'render',
      'list',
      'get',
      'who',
      'delete',
    ].findIndex((v) => id.startsWith(v));
  ops.sort((a, b) =>
    a.op.tags[0] !== b.op.tags[0]
      ? a.op.tags[0] < b.op.tags[0]
        ? -1
        : 1
      : rank(a.op.operationId) - rank(b.op.operationId) || (a.path < b.path ? -1 : 1),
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
      `<p>Examples:</p><pre><code>${esc(s.curl)}\n\n# Node.js\n${esc(s.node)}\n\n# Python\n${esc(s.py)}\n\n# PHP\n${esc(s.php)}</code></pre></section>`,
    );
  }
  return parts.join('\n');
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const [slug, title, summary] of NAV) {
  const body =
    slug === 'reference'
      ? reference()
      : marked.parse(readFileSync(new URL(`content/${slug}.md`, here), 'utf8'), { async: false });
  const description = summary || describe(body);
  if (!description)
    throw new Error(`content/${slug}.md needs an opening paragraph (used as the description)`);
  writeFileSync(new URL(`${slug}.html`, outDir), page(slug, title, body, description));
}
writeFileSync(
  new URL('sitemap.xml', outDir),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${NAV.map(([s]) => `  <url><loc>${esc(`${SITE}/${s}.html`)}</loc></url>`).join('\n')}\n</urlset>\n`,
);
copyFileSync(new URL('../../docs/openapi.json', here), new URL('openapi.json', outDir));
const unlisted = readdirSync(new URL('content/', here)).filter(
  (f) => !NAV.some(([s]) => `${s}.md` === f),
);
if (unlisted.length) throw new Error(`content files missing from NAV: ${unlisted.join(', ')}`);
console.log(`docs built: ${NAV.length} pages, ${Object.keys(spec.paths).length} paths`);
