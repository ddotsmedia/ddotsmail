import { schema } from '@ddotmail/db';
import { eq } from '@ddotmail/db';
import { RouteRegistry, type RouteInfo } from '../access/route-registry.js';
import type { Json, TestApp } from '../test-app.js';

export type Tenant = {
  cookie: string;
  userId: string;
  ids: {
    orgId: string;
    projectId: string;
    environmentId: string;
    keyId: string;
    messageId: string;
    endpointId: string;
    suppressionId: string;
    domainId: string;
    credentialId: string;
    templateId: string;
  };
  token: string;
};

/** Sample bodies for write routes, keyed "METHOD /path". A missing entry fails the suite on purpose. */
export const SAMPLE_BODIES: Record<string, object> = {
  'POST /v1/orgs/:orgId/projects/:projectId/templates': {
    name: 'sample-tpl',
    subject: 's',
    text: 't',
  },
  'POST /v1/orgs/:orgId/projects/:projectId/templates/:templateId/versions': {
    subject: 's',
    text: 't',
  },
  'POST /v1/orgs/:orgId/projects/:projectId/templates/:templateId/versions/:version/publish': {},
  'POST /v1/orgs/:orgId/projects/:projectId/templates/:templateId/versions/:version/render': {
    variables: { name: 'x' },
  },
  'POST /v1/templates': { name: 'sample-key-tpl', subject: 's', text: 't' },
  'POST /v1/templates/:templateId/versions': { subject: 's', text: 't' },
  'POST /v1/templates/:templateId/versions/:version/publish': {},
  'POST /v1/templates/:templateId/versions/:version/render': { variables: { name: 'x' } },
  'POST /v1/orgs/:orgId/projects/:projectId/environments/:environmentId/smtp-credentials': {
    name: 'sample',
  },
  'POST /v1/orgs/:orgId/projects/:projectId/domains': { name: 'sample-new.example.org' },
  'POST /v1/orgs/:orgId/projects/:projectId/domains/:domainId/verify': {},
  'POST /v1/domains/:domainId/verify': {},
  'POST /v1/domains': { name: 'sample-key.example.org' },
  'POST /v1/orgs/:orgId/suppressions': { address: 'sample@example.com' },
  'POST /v1/orgs/:orgId/projects/:projectId/environments/:environmentId/webhooks': {
    url: 'https://hooks.example.com/sample',
    events: ['*'],
  },
  'POST /v1/emails': { from: 'a@iso.dev', to: ['x@example.com'], subject: 's', text: 't' },
  'POST /v1/verifications': { from: 'a@iso.dev', to: 'v@example.com' },
  'POST /v1/verifications/verify': { id: '0194a1b2-0000-7000-8000-000000000000', code: '123456' },
  'POST /v1/verifications/:id/resend': {},
  'POST /v1/orgs': { name: 'Iso', slug: 'iso-sample' },
  'POST /v1/orgs/:orgId/projects': { name: 'N', slug: 'n-sample' },
  'POST /v1/orgs/:orgId/projects/:projectId/environments': { name: 'sample-env' },
  'POST /v1/orgs/:orgId/projects/:projectId/environments/:environmentId/keys': {
    name: 'sample',
    scopes: ['emails:send'],
  },
};

export async function seedTenant(t: TestApp, label: string): Promise<Tenant> {
  const { cookie, userId } = await t.signUp(`${label}@isolation.test`);
  const orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: label, slug: `iso-${label}` }))
    .body.data.id;
  const projectId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: label, slug: 'main' })
  ).body.data.id;
  const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
  const environmentId = envs.body.data[0].id as string;
  const key = await t.req(
    cookie,
    'POST',
    `/v1/orgs/${orgId}/projects/${projectId}/environments/${environmentId}/keys`,
    { name: 'k', scopes: ['emails:send', 'emails:read'] },
  );
  await t.verifyDomain(orgId, projectId, `${label}.iso.dev`);
  const sent = await t.app.inject({
    method: 'POST',
    url: '/v1/emails',
    payload: {
      from: `a@${label}.iso.dev`,
      to: [`rcpt@${label}.example.com`],
      subject: `secret-${label}`,
      text: 'x',
    },
    headers: { authorization: `Bearer ${key.body.data.token}` },
  });
  const messageId = sent.json().data.id as string;
  const envBase = `/v1/orgs/${orgId}/projects/${projectId}/environments/${environmentId}`;
  const endpointId = (
    await t.req(cookie, 'POST', `${envBase}/webhooks`, {
      url: `https://hooks.${label}.example.com/in`,
      events: ['*'],
    })
  ).body.data.id as string;
  const domainId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects/${projectId}/domains`, {
      name: `${label}-sample.example.com`,
    })
  ).body.data.id as string;
  const credentialId = (
    await t.req(cookie, 'POST', `${envBase}/smtp-credentials`, { name: 'smtp' })
  ).body.data.id as string;
  const templateId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects/${projectId}/templates`, {
      name: `tpl-${label}`,
      subject: 'Hi {{name}}',
      text: 'Hello {{name}}',
      variables: { name: { type: 'string', required: true } },
    })
  ).body.data.id as string;
  const suppressionId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/suppressions`, {
      address: `blocked@${label}.example.com`,
    })
  ).body.data.id as string;
  return {
    cookie,
    userId,
    ids: {
      orgId,
      projectId,
      environmentId,
      keyId: key.body.data.id,
      messageId,
      endpointId,
      suppressionId,
      domainId,
      credentialId,
      templateId,
    },
    token: key.body.data.token,
  };
}

const fill = (path: string, p: Record<string, string>) =>
  path.replace(/:(\w+)/g, (_, k: string) => p[k] ?? (k === 'version' ? '1' : ''));

export type Violation = string;

/**
 * For every org-scoped route generated from the registry, tenant `a` must never reach tenant `b`:
 *  - with all of a's ids the response contains none of b's ids;
 *  - swapping any single path id for b's yields 404/403 (never 2xx) and changes nothing of b's.
 */
export async function runIsolation(t: TestApp, a: Tenant, b: Tenant): Promise<Violation[]> {
  const violations: Violation[] = [];
  const routes: RouteInfo[] = t.app
    .get(RouteRegistry)
    .list()
    .filter((r) => r.rule && r.rule.kind !== 'public' && r.rule.kind !== 'platform_admin');
  const bIds = Object.values(b.ids);
  const leaks = (body: unknown) => bIds.filter((id) => JSON.stringify(body).includes(id));
  const bBefore = await snapshot(t, b);

  for (const r of routes) {
    const key = `${r.method} ${r.path}`;
    const needsBody = ['POST', 'PUT', 'PATCH'].includes(r.method);
    const body = needsBody ? SAMPLE_BODIES[key] : undefined;
    if (needsBody && !body) {
      violations.push(`${key}: no SAMPLE_BODIES entry (add one so the route is exercised)`);
      continue;
    }
    const send = async (params: Record<string, string>, cookie: string) =>
      r.rule!.kind === 'apikey'
        ? t.app
            .inject({
              method: r.method as 'GET',
              url: fill(r.path, params),
              headers: { authorization: `Bearer ${cookie}` },
            })
            .then((x) => ({ status: x.statusCode, body: safeJson(x.body) }))
        : t.req(cookie, r.method as 'GET', fill(r.path, params), body);

    // 1. a's own view must not contain any of b's identifiers.
    const own =
      r.rule!.kind === 'apikey' ? await send(a.ids, a.token) : await send(a.ids, a.cookie);
    for (const id of leaks(own.body))
      violations.push(`${key}: own-scope response leaks tenant B id ${id}`);

    // 2. swap each path param for b's id.
    for (const param of Object.keys(a.ids) as (keyof Tenant['ids'])[]) {
      if (!r.path.includes(`:${param}`)) continue;
      const res = await send(
        { ...a.ids, [param]: b.ids[param] },
        r.rule!.kind === 'apikey' ? a.token : a.cookie,
      );
      if (res.status >= 200 && res.status < 300)
        violations.push(`${key}: ${param}=B returned ${res.status}`);
      for (const id of leaks(res.body))
        violations.push(`${key}: ${param}=B leaks tenant B id ${id}`);
    }
  }

  const bAfter = await snapshot(t, b);
  if (JSON.stringify(bBefore) !== JSON.stringify(bAfter))
    violations.push('tenant B data changed during the run');
  return violations;
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

async function snapshot(t: TestApp, b: Tenant): Promise<Json> {
  const org = b.ids.orgId;
  const [projects, envs, keys, audit, hooks, sups, doms, creds, tpls] = await Promise.all([
    t.db.admin.select().from(schema.projects).where(eq(schema.projects.organizationId, org)),
    t.db.admin
      .select()
      .from(schema.environments)
      .where(eq(schema.environments.organizationId, org)),
    t.db.admin
      .select({ id: schema.apiKeys.id, revokedAt: schema.apiKeys.revokedAt })
      .from(schema.apiKeys)
      .where(eq(schema.apiKeys.organizationId, org)),
    t.db.admin
      .select({ id: schema.auditLogs.id })
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.organizationId, org)),
    t.db.admin
      .select({ id: schema.webhookEndpoints.id, status: schema.webhookEndpoints.status })
      .from(schema.webhookEndpoints)
      .where(eq(schema.webhookEndpoints.organizationId, org)),
    t.db.admin
      .select({ id: schema.suppressions.id })
      .from(schema.suppressions)
      .where(eq(schema.suppressions.organizationId, org)),
    t.db.admin
      .select({ id: schema.domains.id, status: schema.domains.status, d: schema.domains.deletedAt })
      .from(schema.domains)
      .where(eq(schema.domains.organizationId, org)),
    t.db.admin
      .select({ id: schema.smtpCredentials.id, r: schema.smtpCredentials.revokedAt })
      .from(schema.smtpCredentials)
      .where(eq(schema.smtpCredentials.organizationId, org)),
    t.db.admin
      .select({
        id: schema.templates.id,
        p: schema.templates.publishedVersion,
        d: schema.templates.deletedAt,
      })
      .from(schema.templates)
      .where(eq(schema.templates.organizationId, org)),
  ]);
  return { projects, envs, keys, audit, hooks, sups, doms, creds, tpls };
}
