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
  await page.getByRole('button', { name: 'Sign up' }).click();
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

  await page.getByPlaceholder('Name').fill('ci-key');
  await page.getByRole('button', { name: 'Create key' }).click();
  await expect(page.getByTestId('new-key')).toHaveText(/^ddm_[0-9a-f]{12}_/);
  await page.getByRole('button', { name: 'I have copied it' }).click();
  await expect(page.getByTestId('new-key')).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'active' })).toBeVisible();

  await page.getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByRole('cell', { name: 'revoked' })).toBeVisible();

  // Signing out sends protected pages back to sign-in.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/orgs');
  await expect(page).toHaveURL(/\/sign-in$/);
});
