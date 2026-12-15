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
a:focus-visible{outline:2px solid #0b5fff;outline-offset:2px}
</style></head><body>
<a class="skip" href="#content">Skip to content</a>
<nav aria-label="Documentation"><a href="${esc(ROOT)}/"><strong>DdotsMail</strong></a><strong>Docs</strong>${NAV.map(([s, t]) => `<a href="${s}.html"${s === slug ? ' class="on" aria-current="page"' : ''}>${esc(t)}</a>`).join('')}</nav>
<main id="content">${body}</main></body></html>
`;
};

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
