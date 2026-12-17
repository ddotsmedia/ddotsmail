/** Dev port map. Everything binds 127.0.0.1 inside 4500-4519 (reserved for DdotsMail). */
export const PORTS = {
  api: 4500,
  dashboard: 4501,
  gateway: 4502,
  worker: 4503,
  smtpSubmission: 4504,
  smtpTls: 4505,
  /** Receive-only bounce listener in the worker (public 25 in production through an override). */
  bounceMx: 4506,
  postgres: 4510,
  redis: 4511,
  mailpitSmtp: 4512,
  mailpitUi: 4513,
} as const;

export const PORT_RANGE = { min: 4500, max: 4519 } as const;
export const DEV_HOST = '127.0.0.1';
export const COMPOSE_PROJECT = 'ddotmail';
export const DOCKER_SUBNET = '172.29.0.0/16';
