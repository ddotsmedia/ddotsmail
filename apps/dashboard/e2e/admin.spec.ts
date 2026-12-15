import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { Client } from 'pg';

const PASSWORD = 'correct horse battery staple';
const ADMIN = 'e2e-admin@example.com';

function totp(secretB32: string, now = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secretB32.replace(/=+$/, '').toUpperCase())
    bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function sql(q: string, params: unknown[] = []) {
  const { ownerUrl } = JSON.parse(readFileSync(path.join(__dirname, '.state.json'), 'utf8'));
  const c = new Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    return await c.query(q, params);
  } finally {
    await c.end();
  }
}

async function signUpAndIn(page: Page, email: string) {
  const origin = { origin: 'http://localhost:4501' };
  await page.request.post('/api/auth/sign-up/email', {
    data: { name: email.split('@')[0], email, password: PASSWORD },
    headers: origin,
  });
  await sql('update users set email_verified = true where email = $1', [email]);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Organizations' })).toBeVisible();
}

test('non-admins see nothing at /admin', async ({ page }) => {
  await signUpAndIn(page, `e2e-user-${Date.now()}@example.com`);
  await page.getByPlaceholder('Name').fill('Victim Co');
  await page.getByPlaceholder('slug').fill('victim-co');
  await page.getByRole('button', { name: 'Create organization' }).click();
  await expect(page.getByRole('link', { name: 'Victim Co' })).toBeVisible();
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'No admin access' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0);
});

test('admin enrols 2FA, then manages an organization and settings', async ({ page }) => {
  await signUpAndIn(page, ADMIN);
  // Admins see an Admin link in the top bar.
  await page.getByRole('navigation').getByRole('link', { name: 'Admin', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Two-factor authentication required' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Set up two-factor authentication' }).click();

  await page.getByLabel('Current password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Set up' }).click();
  const secret = (await page.locator('.token').first().textContent())!.trim();
  await page.getByLabel('Code').fill(totp(secret));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Two-factor authentication is on')).toBeVisible();

  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByText('Organizations').first()).toBeVisible();

  await page.getByLabel('Admin').getByRole('link', { name: 'Organizations' }).click();
  await page.getByLabel('Search').fill('victim');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: 'Victim Co' }).click();
  await expect(page.getByRole('heading', { name: /Victim Co/ })).toBeVisible();

  await page.getByRole('button', { name: 'Suspend sending' }).click();
  await page.getByLabel('Reason').fill('e2e check');
  await page.getByRole('button', { name: 'Suspend sending' }).click();
  await expect(page.getByText('Suspended').first()).toBeVisible();
  await page.getByRole('button', { name: 'Unsuspend and resolve flags' }).click();
  await expect(page.getByRole('button', { name: 'Suspend sending' })).toBeVisible();

  await page.getByLabel('Lift new-account warm-up caps').check();
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.getByText('warm-up exempt')).toBeVisible();

  await page.getByRole('link', { name: 'Audit log', exact: true }).last().click();
  await expect(page.getByText('admin.organization.limits_changed')).toBeVisible();

  await page.goto('/admin/settings');
  await page.getByLabel('Announcement').fill('Planned maintenance at 22:00');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.goto('/orgs');
  await expect(page.getByRole('status').filter({ hasText: 'Planned maintenance' })).toBeVisible();

  for (const p of [
    'users',
    'domains',
    'api-keys',
    'emails',
    'queue',
    'deliverability',
    'abuse',
    'webhooks',
    'plans',
  ]) {
    await page.goto(`/admin/${p}`);
    await expect(page.locator('.error')).toHaveCount(0);
    await expect(page.locator('h1')).toBeVisible();
  }
});
