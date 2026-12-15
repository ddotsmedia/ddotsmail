import { describe, expect, it } from 'vitest';
import { oauthErrorMessage } from './sign-in-form';

describe('oauthErrorMessage', () => {
  it('is silent without an error code', () => {
    expect(oauthErrorMessage(undefined)).toBeNull();
  });
  it('explains a refused link and never blames the user for provider errors', () => {
    expect(oauthErrorMessage('account_not_linked')).toMatch(/already exists/);
    expect(oauthErrorMessage('SIGNUP_CLOSED')).toMatch(/closed/);
    expect(oauthErrorMessage('something_else')).toMatch(/failed/);
  });
});
