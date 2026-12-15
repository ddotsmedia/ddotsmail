export const KEY_PEPPER = Symbol('KEY_PEPPER');
export const WEBHOOK_OPTS = Symbol('WEBHOOK_OPTS');
export type WebhookOpts = {
  authSecret: string;
  allowHttp: boolean;
  resolve?: import('@ddotmail/engine').Resolver;
};
