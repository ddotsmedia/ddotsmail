import { expect, test } from '@playwright/test';

test('sign-up explains verification, offers resend and warns when email is not set up', async ({
  page,
}) => {
  const email = `e2e-verify-${Date.now()}@example.com`;
  await page.goto('/sign-in?mode=sign-up');
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Name').fill('Verify Me');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  // The e2e stack has no sending provider.
  await expect(page.getByText('Email sending is not set up on this server yet')).toBeVisible();
  await page.getByRole('button', { name: 'Resend email' }).click();
  await expect(page.getByText('Sent again')).toBeVisible();

  // Signing in before verifying lands on the same screen, not a silent form.
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  await page.goto('/sign-in?verified=1');
  await expect(page.getByText('Your email is confirmed')).toBeVisible();
});
