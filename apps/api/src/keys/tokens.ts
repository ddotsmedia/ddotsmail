export const KEY_PEPPER = Symbol('KEY_PEPPER');
export const WEBHOOK_OPTS = Symbol('WEBHOOK_OPTS');
export type WebhookOpts = {
  authSecret: string;
  allowHttp: boolean;
  resolve?: import('@ddotmail/engine').Resolver;
};
export const INBOUND_SECRETS = Symbol('INBOUND_SECRETS');
export type InboundSecrets = { resend?: string };
export const DOMAIN_OPTS = Symbol('DOMAIN_OPTS');
export type DomainOpts = {
  authSecret: string;
  baseDomain: string;
  resolver: import('@ddotmail/engine').DnsResolver;
};
