import type { AuthMailer } from './auth.js';

/** Dev mailer: logs only that a message was queued, never the token/URL. Real delivery arrives with the engine (M3+). */
export const logMailer: AuthMailer = {
  async sendVerification(to) {
    console.log(`[auth] verification email queued for ${to}`);
  },
  async sendPasswordReset(to) {
    console.log(`[auth] password reset email queued for ${to}`);
  },
};
