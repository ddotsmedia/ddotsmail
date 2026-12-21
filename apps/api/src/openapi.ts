import 'reflect-metadata';
import { z } from 'zod';
import {
  API_SCOPES,
  resendVerificationSchema,
  startVerificationSchema,
  submitEmailSchema,
  verifyVerificationSchema,
} from '@ddotmail/shared';
import { scanController, type RouteInfo } from './access/route-registry.js';
import { ApiDomainsController, createDomain } from './domains/domains.controller.js';
import { EmailsController } from './email/emails.controller.js';
import { VerificationsController } from './verification/verification.controller.js';
import { WhoamiController } from './keys/whoami.controller.js';
import {
  ApiTemplatesController,
  createTemplate,
  renderBody,
  versionBody,
} from './templates/templates.controller.js';
import { ApiUsageController } from './usage/usage.controller.js';

/** The machine API: every controller whose routes accept an API key. */
export const PUBLIC_API_CONTROLLERS = [
  EmailsController,
  ApiDomainsController,
  ApiTemplatesController,
  ApiUsageController,
  VerificationsController,
  WhoamiController,
] as const;

const BODIES: Record<string, z.ZodType> = {
  'EmailsController.send': submitEmailSchema,
  'VerificationsController.start': startVerificationSchema,
  'VerificationsController.verify': verifyVerificationSchema,
  'VerificationsController.resend': resendVerificationSchema,
  'ApiDomainsController.create': createDomain,
  'ApiTemplatesController.create': createTemplate,
  'ApiTemplatesController.addVersion': versionBody,
  'ApiTemplatesController.render': renderBody,
};

const QUERIES: Record<string, { name: string; description: string; schema: object }[]> = {
  'EmailsController.list': [
    {
      name: 'limit',
      description: 'Page size, 1 to 100 (default 20).',
      schema: { type: 'integer' },
    },
    {
      name: 'cursor',
      description: 'Opaque cursor from `next_cursor`.',
      schema: { type: 'string' },
    },
  ],
  'ApiUsageController.get': [
    { name: 'from', description: 'First day, YYYY-MM-DD.', schema: { type: 'string' } },
    { name: 'to', description: 'Last day, YYYY-MM-DD.', schema: { type: 'string' } },
    { name: 'group_by', description: 'day, metric or stream.', schema: { type: 'string' } },
  ],
};

const SUMMARY: Record<string, string> = {
  'EmailsController.send': 'Send an email (queued; returns 202 with the message id)',
  'VerificationsController.start':
    'Start an email verification (sends a code, and a link if link_url is set)',
  'VerificationsController.verify': 'Check a verification code or token (single use)',
  'VerificationsController.resend': 'Send a new code for a pending verification',
  'EmailsController.list': 'List sent emails, newest first',
  'EmailsController.get': 'Get an email and its recipients',
  'EmailsController.events': 'List an email’s delivery events',
  'ApiDomainsController.list': 'List sending domains',
  'ApiDomainsController.create': 'Add a sending domain',
  'ApiDomainsController.get': 'Get a domain with its DNS records',
  'ApiDomainsController.verify': 'Check the domain’s DNS now',
  'ApiDomainsController.remove': 'Remove a domain',
  'ApiTemplatesController.list': 'List templates',
  'ApiTemplatesController.create': 'Create a template (version 1, unpublished)',
  'ApiTemplatesController.get': 'Get a template and its versions',
  'ApiTemplatesController.remove': 'Delete a template',
  'ApiTemplatesController.addVersion': 'Add a template version',
  'ApiTemplatesController.publish': 'Publish a template version',
  'ApiTemplatesController.render': 'Render a template version with variables (preview)',
  'ApiUsageController.get': 'Usage of this key’s project',
  'WhoamiController.whoami': 'Describe the calling API key',
};

const RETRY_SAFE_POSTS = new Set([
  'ApiDomainsController.verify',
  'ApiTemplatesController.publish',
  'ApiTemplatesController.render',
]);

const OPERATION_IDS: Record<string, string> = {
  'EmailsController.send': 'sendEmail',
  'VerificationsController.start': 'startVerification',
  'VerificationsController.verify': 'verifyVerification',
  'VerificationsController.resend': 'resendVerification',
  'EmailsController.list': 'listEmails',
  'EmailsController.get': 'getEmail',
  'EmailsController.events': 'listEmailEvents',
  'ApiDomainsController.list': 'listDomains',
  'ApiDomainsController.create': 'createDomain',
  'ApiDomainsController.get': 'getDomain',
  'ApiDomainsController.verify': 'verifyDomain',
  'ApiDomainsController.remove': 'deleteDomain',
  'ApiTemplatesController.list': 'listTemplates',
  'ApiTemplatesController.create': 'createTemplate',
  'ApiTemplatesController.get': 'getTemplate',
  'ApiTemplatesController.remove': 'deleteTemplate',
  'ApiTemplatesController.addVersion': 'createTemplateVersion',
  'ApiTemplatesController.publish': 'publishTemplateVersion',
  'ApiTemplatesController.render': 'renderTemplateVersion',
  'ApiUsageController.get': 'getUsage',
  'WhoamiController.whoami': 'whoami',
};

const toOpenApiPath = (p: string) => p.replace(/:([A-Za-z]+)/g, '{$1}');
const paramNames = (p: string) => [...p.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]!);
const jsonSchema = (s: z.ZodType) => {
  const out = z.toJSONSchema(s, {
    io: 'input',
    unrepresentable: 'any',
    target: 'draft-2020-12',
  }) as Record<string, unknown>;
  delete out.$schema;
  return out;
};

export function apiKeyRoutes(): RouteInfo[] {
  return PUBLIC_API_CONTROLLERS.flatMap((c) => scanController(c)).filter(
    (r) => r.rule?.kind === 'apikey',
  );
}

export function buildOpenApi(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of apiKeyRoutes()) {
    const id = `${r.controller}.${r.handler}`;
    const method = r.method.toLowerCase();
    const scope = r.rule?.kind === 'apikey' ? r.rule.scope : undefined;
    const status =
      r.method === 'POST' && ['send', 'start', 'resend'].includes(r.handler) ? '202' : '2XX';
    const body = BODIES[id];
    (paths[toOpenApiPath(`/${r.path.replace(/^\/?v1\//, '')}`)] ??= {})[method] = {
      operationId: OPERATION_IDS[id] ?? id,
      summary: SUMMARY[id] ?? id,
      // Generator hints: retry on 429/5xx only when it cannot duplicate work.
      'x-retry-safe': method === 'get' || method === 'delete' || RETRY_SAFE_POSTS.has(id),
      ...(id === 'EmailsController.send' ? { 'x-idempotency-key': true } : {}),
      tags: [r.controller.replace(/^Api/, '').replace(/Controller$/, '')],
      security: [{ bearerAuth: scope ? [scope] : [] }],
      parameters: [
        ...paramNames(r.path).map((name) => ({
          name,
          in: 'path',
          required: true,
          schema: { type: name === 'version' ? 'integer' : 'string' },
        })),
        ...(QUERIES[id] ?? []).map((q) => ({ ...q, in: 'query', required: false })),
      ],
      ...(body
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: jsonSchema(body) } },
            },
          }
        : {}),
      responses: {
        [status]: {
          description:
            'Success (an idempotent replay of a send returns 200). The payload is wrapped as `{ "data": ... }`.',
          content: { 'application/json': { schema: { type: 'object' } } },
        },
        '4XX': {
          description: 'Error (problem+json with a stable `code`).',
          content: {
            'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
          },
        },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'DdotsMail API',
      version: '1.0.0',
      description:
        'Send and track email. Authenticate with an API key: `Authorization: Bearer ddm_...`. Send requests accept an `Idempotency-Key` header.',
    },
    servers: [
      {
        url: '{baseUrl}/v1',
        variables: { baseUrl: { default: 'https://api.ddotsmail.com' } },
      },
    ],
    paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => (a < b ? -1 : 1))),
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: `API key. Scopes: ${API_SCOPES.join(', ')}.`,
        },
      },
      schemas: {
        Problem: {
          type: 'object',
          required: ['status', 'code'],
          properties: {
            type: { type: 'string' },
            title: { type: 'string' },
            status: { type: 'integer' },
            code: { type: 'string' },
            message: { type: 'string' },
          },
        },
      },
    },
  };
}
