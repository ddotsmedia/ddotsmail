import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { uuidv7 } from './uuid.js';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const id = () => uuid('id').primaryKey().$defaultFn(uuidv7);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const ROLES = ['owner', 'admin', 'developer', 'viewer', 'billing'] as const;
export type Role = (typeof ROLES)[number];

/* ---------- Global identity (Better Auth owned; no RLS) ---------- */

export const users = pgTable(
  'users',
  {
    id: id(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
    isPlatformAdmin: boolean('is_platform_admin').notNull().default(false),
    /** Set by a platform admin: the user cannot sign in and existing sessions are revoked. */
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    disabledReason: text('disabled_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_email_uq').on(t.email)],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('auth_sessions_token_uq').on(t.token),
    index('auth_sessions_user_idx').on(t.userId),
    index('auth_sessions_expires_idx').on(t.expiresAt),
  ],
);

export const authAccounts = pgTable(
  'auth_accounts',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('auth_accounts_user_idx').on(t.userId)],
);

export const authVerifications = pgTable(
  'auth_verifications',
  {
    id: id(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('auth_verifications_identifier_idx').on(t.identifier)],
);

export const authTwoFactor = pgTable(
  'auth_two_factor',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    verified: boolean('verified').notNull().default(true),
    failedVerificationCount: integer('failed_verification_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
  },
  (t) => [index('auth_two_factor_user_idx').on(t.userId)],
);

/* ---------- Tenancy (RLS on organization_id) ---------- */

export const organizations = pgTable(
  'organizations',
  {
    id: id(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    status: text('status').notNull().default('active'),
    billingEmail: text('billing_email'),
    region: text('region').notNull().default('default'),
    /** Set by abuse controls (admin role only; a trigger blocks tenant writes). */
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    suspensionReason: text('suspension_reason'),
    /** Skips new-account warm-up caps (platform admin decision). */
    warmupExempt: boolean('warmup_exempt').notNull().default(false),
    /** Platform admin overrides (admin role only; a trigger blocks tenant writes). */
    planOverrideId: uuid('plan_override_id'),
    limitOverrides: jsonb('limit_overrides')
      .$type<{ monthly_emails?: number; daily_emails?: number | null }>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('organizations_slug_uq').on(t.slug),
    index('organizations_status_idx').on(t.status),
  ],
);

export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('memberships_org_user_uq').on(t.organizationId, t.userId),
    index('memberships_user_idx').on(t.userId),
  ],
);

export const invitations = pgTable(
  'invitations',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    tokenHash: bytea('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('invitations_token_uq').on(t.tokenHash),
    index('invitations_org_email_idx').on(t.organizationId, t.email),
  ],
);

export const projects = pgTable(
  'projects',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    defaultStream: text('default_stream').notNull().default('transactional'),
    status: text('status').notNull().default('active'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('projects_org_slug_uq').on(t.organizationId, t.slug),
    unique('projects_org_id_uq').on(t.organizationId, t.id),
  ],
);

export const environments = pgTable(
  'environments',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    name: text('name').notNull(),
    sandbox: boolean('sandbox').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
      name: 'environments_org_project_fk',
    }).onDelete('cascade'),
    unique('environments_project_name_uq').on(t.projectId, t.name),
    unique('environments_org_id_uq').on(t.organizationId, t.id),
  ],
);

export const apiKeys = pgTable(
  'api_keys',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    environmentId: uuid('environment_id').notNull(),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: bytea('key_hash').notNull(),
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
      name: 'api_keys_org_project_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.organizationId, t.environmentId],
      foreignColumns: [environments.organizationId, environments.id],
      name: 'api_keys_org_env_fk',
    }).onDelete('cascade'),
    uniqueIndex('api_keys_prefix_uq').on(t.prefix),
    index('api_keys_project_revoked_idx').on(t.projectId, t.revokedAt),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    organizationId: uuid('organization_id'),
    actorUserId: uuid('actor_user_id'),
    actorType: text('actor_type').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    metadata: jsonb('metadata')
      .notNull()
      .default(sql`'{}'::jsonb`),
    ip: inet('ip'),
    seq: integer('seq').generatedAlwaysAsIdentity(),
    createdAt: createdAt(),
  },
  (t) => [index('audit_logs_org_created_idx').on(t.organizationId, t.createdAt)],
);

/** Tables protected by org-id RLS (organizations is special-cased by id). */
export const TENANT_TABLES = [
  'usage_records',
  'subscriptions',
  'invoices',
  'templates',
  'template_versions',
  'smtp_credentials',
  'domains',
  'domain_dns_records',
  'suppressions',
  'webhook_endpoints',
  'webhook_deliveries',
  'provider_attempts',
  'idempotency_keys',
  'email_messages',
  'email_recipients',
  'email_events',
  'outbox_events',
  'memberships',
  'invitations',
  'projects',
  'environments',
  'api_keys',
  'audit_logs',
  'email_verifications',
  'email_verification_sends',
] as const;

/* ---------- Email engine (RLS on organization_id) ---------- */

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body'),
    messageId: uuid('message_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
      name: 'idempotency_keys_org_project_fk',
    }).onDelete('cascade'),
    unique('idempotency_keys_project_key_uq').on(t.projectId, t.key),
    index('idempotency_keys_expires_idx').on(t.expiresAt),
  ],
);

export const templates = pgTable(
  'templates',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    name: text('name').notNull(),
    /** Version number that sends use; null until a version is published. */
    publishedVersion: integer('published_version'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
      name: 'templates_org_project_fk',
    }).onDelete('cascade'),
    unique('templates_org_id_uq').on(t.organizationId, t.id),
    uniqueIndex('templates_project_name_uq')
      .on(t.projectId, t.name)
      .where(sql`deleted_at is null`),
  ],
);

/** Versions are immutable: an edit is a new version. */
export const templateVersions = pgTable(
  'template_versions',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    templateId: uuid('template_id').notNull(),
    version: integer('version').notNull(),
    subject: text('subject').notNull(),
    html: text('html'),
    text: text('text'),
    variablesSchema: jsonb('variables_schema')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.templateId],
      foreignColumns: [templates.organizationId, templates.id],
      name: 'template_versions_org_template_fk',
    }).onDelete('cascade'),
    unique('template_versions_template_version_uq').on(t.templateId, t.version),
    unique('template_versions_org_id_uq').on(t.organizationId, t.id),
  ],
);

export const emailMessages = pgTable(
  'email_messages',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    environmentId: uuid('environment_id').notNull(),
    source: text('source').notNull().default('api'),
    stream: text('stream').notNull().default('transactional'),
    fromAddress: text('from_address').notNull(),
    replyTo: text('reply_to').array(),
    subject: text('subject').notNull(),
    html: text('html'),
    text: text('text'),
    headers: jsonb('headers')
      .notNull()
      .default(sql`'{}'::jsonb`),
    tags: jsonb('tags')
      .notNull()
      .default(sql`'[]'::jsonb`),
    apiKeyId: uuid('api_key_id').references(() => apiKeys.id, { onDelete: 'set null' }),
    templateVersionId: uuid('template_version_id'),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    status: text('status').notNull().default('accepted'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
      name: 'email_messages_org_project_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.organizationId, t.environmentId],
      foreignColumns: [environments.organizationId, environments.id],
      name: 'email_messages_org_env_fk',
    }).onDelete('cascade'),
    unique('email_messages_org_id_uq').on(t.organizationId, t.id),
    index('email_messages_env_created_idx').on(t.environmentId, t.createdAt),
    index('email_messages_org_status_idx').on(t.organizationId, t.status, t.createdAt),
  ],
);

export const emailRecipients = pgTable(
  'email_recipients',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    messageId: uuid('message_id').notNull(),
    type: text('type').notNull(),
    address: text('address').notNull(),
    state: text('state').notNull().default('queued'),
    providerMessageId: text('provider_message_id'),
    bounceType: text('bounce_type'),
    attemptCount: integer('attempt_count').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    firstAttemptAt: timestamp('first_attempt_at', { withTimezone: true }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.messageId],
      foreignColumns: [emailMessages.organizationId, emailMessages.id],
      name: 'email_recipients_org_message_fk',
    }).onDelete('cascade'),
    unique('email_recipients_org_id_uq').on(t.organizationId, t.id),
    index('email_recipients_message_idx').on(t.messageId),
    index('email_recipients_org_created_idx').on(t.organizationId, t.createdAt),
    index('email_recipients_org_address_idx').on(t.organizationId, t.address),
  ],
);

export const emailEvents = pgTable(
  'email_events',
  {
    id: id(),
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    environmentId: uuid('environment_id').notNull(),
    messageId: uuid('message_id').notNull(),
    recipientId: uuid('recipient_id').notNull(),
    type: text('type').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    source: text('source').notNull().default('internal'),
    provider: text('provider'),
    providerEventId: text('provider_event_id'),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    dedupeKey: text('dedupe_key').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.recipientId],
      foreignColumns: [emailRecipients.organizationId, emailRecipients.id],
      name: 'email_events_org_recipient_fk',
    }).onDelete('cascade'),
    uniqueIndex('email_events_dedupe_uq').on(t.dedupeKey),
    index('email_events_message_idx').on(t.messageId, t.seq),
    index('email_events_env_occurred_idx').on(t.environmentId, t.occurredAt),
  ],
);

export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    topic: text('topic').notNull(),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [
    index('outbox_events_pending_idx')
      .on(t.availableAt)
      .where(sql`dispatched_at is null`),
    index('outbox_events_org_idx').on(t.organizationId),
  ],
);

export const providerAttempts = pgTable(
  'provider_attempts',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    messageId: uuid('message_id').notNull(),
    recipientId: uuid('recipient_id').notNull(),
    attemptNo: integer('attempt_no').notNull(),
    provider: text('provider').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    outcome: text('outcome'),
    httpStatus: integer('http_status'),
    providerErrorCode: text('provider_error_code'),
    providerMessageId: text('provider_message_id'),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.recipientId],
      foreignColumns: [emailRecipients.organizationId, emailRecipients.id],
      name: 'provider_attempts_org_recipient_fk',
    }).onDelete('cascade'),
    unique('provider_attempts_recipient_attempt_uq').on(t.recipientId, t.attemptNo),
  ],
);

export const suppressions = pgTable(
  'suppressions',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** null = organization-wide */
    projectId: uuid('project_id'),
    address: text('address').notNull(),
    reason: text('reason').notNull(),
    stream: text('stream').notNull().default('all'),
    sourceEventId: uuid('source_event_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('suppressions_lookup_idx').on(t.organizationId, t.address),
    uniqueIndex('suppressions_scope_uq').on(
      t.organizationId,
      sql`coalesce(${t.projectId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.stream,
      t.address,
    ),
  ],
);

export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    environmentId: uuid('environment_id').notNull(),
    url: text('url').notNull(),
    /** AES-256-GCM sealed signing secret (never returned after creation). */
    secretEnc: text('secret_enc').notNull(),
    events: text('events').array().notNull(),
    status: text('status').notNull().default('active'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    disabledReason: text('disabled_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.environmentId],
      foreignColumns: [environments.organizationId, environments.id],
      name: 'webhook_endpoints_org_env_fk',
    }).onDelete('cascade'),
    unique('webhook_endpoints_org_id_uq').on(t.organizationId, t.id),
    index('webhook_endpoints_env_idx').on(t.environmentId, t.status),
  ],
);

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    endpointId: uuid('endpoint_id').notNull(),
    eventId: uuid('event_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    state: text('state').notNull().default('pending'),
    attemptCount: integer('attempt_count').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastStatus: integer('last_status'),
    lastError: text('last_error'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.endpointId],
      foreignColumns: [webhookEndpoints.organizationId, webhookEndpoints.id],
      name: 'webhook_deliveries_org_endpoint_fk',
    }).onDelete('cascade'),
    unique('webhook_deliveries_endpoint_event_uq').on(t.endpointId, t.eventId),
    index('webhook_deliveries_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`state = 'pending'`),
  ],
);

export const domains = pgTable(
  'domains',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').notNull(),
    /** Lowercase, punycode (A-label) form. */
    name: text('name').notNull(),
    status: text('status').notNull().default('pending'),
    failureReason: text('failure_reason'),
    /** Published as `_ddotmail-verify.<name>` TXT to prove ownership. */
    verificationToken: text('verification_token').notNull(),
    dkimSelector: text('dkim_selector').notNull().default('ddotmail'),
    dkimPublicKey: text('dkim_public_key').notNull(),
    /** Sealed with the AES-256-GCM helper; never returned by the API. */
    dkimPrivateKeyEnc: text('dkim_private_key_enc').notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    nextCheckAt: timestamp('next_check_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
      name: 'domains_org_project_fk',
    }).onDelete('cascade'),
    unique('domains_org_id_uq').on(t.organizationId, t.id),
    uniqueIndex('domains_org_name_uq')
      .on(t.organizationId, t.name)
      .where(sql`deleted_at is null`),
    /** A name can be verified in exactly one organization. */
    uniqueIndex('domains_verified_name_uq')
      .on(t.name)
      .where(sql`status = 'verified' and deleted_at is null`),
    index('domains_project_idx').on(t.projectId),
    index('domains_due_idx')
      .on(t.nextCheckAt)
      .where(sql`deleted_at is null`),
  ],
);

export const domainDnsRecords = pgTable(
  'domain_dns_records',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    domainId: uuid('domain_id').notNull(),
    purpose: text('purpose').notNull(),
    type: text('type').notNull().default('TXT'),
    host: text('host').notNull(),
    expectedValue: text('expected_value').notNull(),
    /** Required records gate verification; the rest are advisory (DMARC). */
    required: boolean('required').notNull().default(true),
    observedValue: text('observed_value'),
    status: text('status').notNull().default('pending'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.domainId],
      foreignColumns: [domains.organizationId, domains.id],
      name: 'domain_dns_records_org_domain_fk',
    }).onDelete('cascade'),
    uniqueIndex('domain_dns_records_purpose_uq').on(t.domainId, t.purpose),
  ],
);

export const smtpCredentials = pgTable(
  'smtp_credentials',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    environmentId: uuid('environment_id').notNull(),
    name: text('name').notNull(),
    /** Public login name, `smtp_<12 hex>`; globally unique so the gateway can find it before any tenant is known. */
    username: text('username').notNull(),
    /** HMAC-SHA256(pepper, password) of a 256-bit random password that is shown once. */
    passwordHash: bytea('password_hash').notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.environmentId],
      foreignColumns: [environments.organizationId, environments.id],
      name: 'smtp_credentials_org_env_fk',
    }).onDelete('cascade'),
    uniqueIndex('smtp_credentials_username_uq').on(t.username),
    index('smtp_credentials_env_idx').on(t.environmentId),
  ],
);

/** Written only by the rollup worker (admin role); tenants can read their own rows. */
export const usageRecords = pgTable(
  'usage_records',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').notNull(),
    period: date('period', { mode: 'string' }).notNull(),
    metric: text('metric').notNull(),
    stream: text('stream').notNull(),
    quantity: bigint('quantity', { mode: 'number' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('usage_records_uq').on(t.organizationId, t.projectId, t.period, t.metric, t.stream),
    index('usage_records_org_period_idx').on(t.organizationId, t.period),
  ],
);

export const RECIPIENT_STATES = [
  'queued',
  'sending',
  'sent',
  'delivered',
  'bounced',
  'complained',
  'suppressed',
  'failed',
  'deferred',
] as const;

/* ---------- Billing and abuse (M12) ---------- */

/** Global catalogue. Read by everyone, written by the admin role only. */
export const plans = pgTable(
  'plans',
  {
    id: id(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    monthlyPriceMinor: bigint('monthly_price_minor', { mode: 'number' }).notNull().default(0),
    currency: text('currency').notNull().default('USD'),
    includedEmails: bigint('included_emails', { mode: 'number' }).notNull(),
    /** daily_emails: hard cap per UTC day (optional). */
    limits: jsonb('limits')
      .$type<{ daily_emails?: number }>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('plans_code_uq').on(t.code)],
);

/** Card data is never stored; only the provider's ids. Written by the admin role (billing webhooks). */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id),
    status: text('status').notNull(),
    providerCustomerId: text('provider_customer_id'),
    providerSubscriptionId: text('provider_subscription_id'),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).notNull(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
    cancelAt: timestamp('cancel_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('subscriptions_one_active_uq')
      .on(t.organizationId)
      .where(sql`${t.status} in ('active','trialing','past_due')`),
  ],
);

/** Append-only after issue (the admin role may only change status). */
export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
    number: text('number').notNull(),
    period: text('period').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    status: text('status').notNull(),
    providerInvoiceId: text('provider_invoice_id'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    pdfRef: text('pdf_ref'),
  },
  (t) => [
    uniqueIndex('invoices_number_uq').on(t.number),
    index('invoices_org_idx').on(t.organizationId, t.issuedAt),
  ],
);

/** Review queue for abuse signals. Platform admins only: the app role has no access. */
export const abuseFlags = pgTable(
  'abuse_flags',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    level: text('level').notNull(),
    value: doublePrecision('value').notNull(),
    windowDays: integer('window_days').notNull(),
    sample: bigint('sample', { mode: 'number' }).notNull(),
    state: text('state').notNull().default('open'),
    details: jsonb('details')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by'),
  },
  (t) => [index('abuse_flags_state_idx').on(t.state, t.createdAt)],
);

/** Platform-wide settings (signup switch, announcement). Admin role only. */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
});

/* ---------- Email verification service (RLS on organization_id) ---------- */

/** One verification attempt-set for an address. Codes and tokens are stored only as keyed hashes. */
export const emailVerifications = pgTable(
  'email_verifications',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    environmentId: uuid('environment_id').notNull(),
    address: text('address').notNull(),
    fromAddress: text('from_address').notNull(),
    appName: text('app_name').notNull(),
    linkUrl: text('link_url'),
    codeHash: bytea('code_hash').notNull(),
    tokenHash: bytea('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ttlSeconds: integer('ttl_seconds').notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    sendCount: integer('send_count').notNull().default(0),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
      name: 'email_verifications_org_project_fk',
    }).onDelete('cascade'),
    unique('email_verifications_org_id_uq').on(t.organizationId, t.id),
    index('email_verifications_project_address_idx').on(t.projectId, t.address),
  ],
);

/** Append-only log of every verification email requested; drives the per-address and per-key rate limits. */
export const emailVerificationSends = pgTable(
  'email_verification_sends',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    projectId: uuid('project_id').notNull(),
    environmentId: uuid('environment_id').notNull(),
    verificationId: uuid('verification_id').notNull(),
    apiKeyId: uuid('api_key_id'),
    address: text('address').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.organizationId, t.verificationId],
      foreignColumns: [emailVerifications.organizationId, emailVerifications.id],
      name: 'email_verification_sends_verification_fk',
    }).onDelete('cascade'),
    index('email_verification_sends_addr_idx').on(t.projectId, t.address, t.sentAt),
    index('email_verification_sends_key_idx').on(t.apiKeyId, t.sentAt),
  ],
);
