import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { Client } from 'pg';

const EMAIL = `e2e-${Date.now()}@example.com`;
const PASSWORD = 'correct horse battery staple';

test('sign up, verify, sign in, create org + project, issue and revoke an API key', async ({
  page,
}) => {
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill('E2E User');
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  // Email delivery is covered by API tests; here the mailbox step is replaced by flipping the flag.
  const { ownerUrl } = JSON.parse(readFileSync(path.join(__dirname, '.state.json'), 'utf8'));
  const pool = new Client({ connectionString: ownerUrl });
  await pool.connect();
  await pool.query('update users set email_verified = true where email = $1', [EMAIL]);
  await pool.end();

  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Organizations' })).toBeVisible();

  await page.getByPlaceholder('Name').fill('Acme');
  await page.getByPlaceholder('slug').fill('acme-e2e');
  await page.getByRole('button', { name: 'Create organization' }).click();
  await page.getByRole('link', { name: 'Acme' }).click();

  await page.getByPlaceholder('Name').fill('Website');
  await page.getByPlaceholder('slug').fill('website');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('link', { name: 'Website' }).click();

  await expect(page.getByRole('link', { name: 'production' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'development' })).toBeVisible();
  await page.getByRole('link', { name: 'production' }).click();

  await page.getByPlaceholder('Name', { exact: true }).fill('ci-key');
  await page.getByRole('button', { name: 'Create key' }).click();
  await expect(page.getByTestId('new-key')).toHaveText(/^ddm_[0-9a-f]{12}_/);
  await page.getByRole('button', { name: 'I have copied it' }).click();
  await expect(page.getByTestId('new-key')).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'active' })).toBeVisible();

  await page.getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByRole('cell', { name: 'revoked' })).toBeVisible();

  // Webhooks: unsafe destinations are refused with a visible error.
  await page
    .getByPlaceholder('https://example.com/webhooks/ddotmail')
    .fill('http://127.0.0.1/hook');
  await page.getByRole('button', { name: 'Add endpoint' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('No endpoints yet.')).toBeVisible();

  // Message logs: send via the sandbox environment and read the timeline.
  await page.getByRole('link', { name: 'Environments' }).click();
  await page.getByRole('link', { name: 'development' }).click();
  await page.getByPlaceholder('Name', { exact: true }).fill('dev-key');
  await page.getByRole('button', { name: 'Create key' }).click();
  const devKey = (await page.getByTestId('new-key').textContent()) ?? '';
  const sent = await page.request.post('/api/v1/emails', {
    headers: { authorization: `Bearer ${devKey}` },
    data: { from: 'a@acme.dev', to: ['b@example.com'], subject: 'Logged mail', text: 'hi' },
  });
  expect(sent.ok()).toBeTruthy();
  await page.getByRole('link', { name: 'Message logs' }).click();
  await page.getByRole('button', { name: 'Timeline' }).click();
  await expect(page.getByTestId('timeline')).toContainText('b@example.com');

  // Templates: create, preview in a sandboxed frame, publish.
  await page.getByRole('link', { name: 'Environment', exact: false }).first().click();
  await page.getByRole('link', { name: 'Environments' }).click();
  await page.getByRole('link', { name: 'Templates' }).click();
  await page.getByPlaceholder('name', { exact: true }).fill('welcome');
  await page.getByPlaceholder('subject, e.g. Welcome {{name}}').fill('Welcome {{name}}');
  await page.getByPlaceholder('HTML with {{variables}}').fill('<h1>Hi {{name}}</h1>');
  await page
    .getByPlaceholder(/Variables schema/)
    .fill('{"name":{"type":"string","required":true}}');
  await page.getByRole('button', { name: 'Create template' }).click();
  await page.getByRole('link', { name: 'welcome' }).click();
  await expect(page.getByRole('heading', { name: 'welcome (v1)' })).toBeVisible();
  await page.locator('textarea').first().fill('{"name":"<i>Ann</i>"}');
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByText('Welcome <i>Ann</i>')).toBeVisible();
  const frame = page.frameLocator('iframe[title="preview"]');
  await expect(frame.locator('h1')).toHaveText('Hi <i>Ann</i>');
  await expect(page.locator('iframe[title="preview"]')).toHaveAttribute('sandbox', '');
  await page.getByRole('button', { name: 'Publish v1' }).click();
  await expect(page.getByText('published v1')).toBeVisible();

  // Organization pages: plan and usage, suppressions, members, audit log.
  await page.goto('/orgs');
  await page.getByRole('link', { name: 'Acme' }).click();
  await page.getByRole('link', { name: 'Plan and usage' }).click();
  await expect(page.getByRole('heading', { name: 'Free plan' })).toBeVisible();
  await expect(page.getByText('of 3,000')).toBeVisible();
  await page.getByRole('link', { name: 'Suppressions' }).click();
  await page.getByPlaceholder('address@example.com').fill('Blocked@Example.com');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('cell', { name: 'blocked@example.com' })).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No suppressed addresses.')).toBeVisible();
  await page.getByRole('link', { name: 'Members' }).click();
  await expect(page.getByRole('cell', { name: EMAIL })).toBeVisible();
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByText('suppression.removed')).toBeVisible();

  // Signing out sends protected pages back to sign-in.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/orgs');
  await expect(page).toHaveURL(/\/sign-in$/);
});
