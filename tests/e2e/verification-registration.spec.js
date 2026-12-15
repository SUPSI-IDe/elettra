import { test, expect } from '@playwright/test';
import { mockTurnstile, captchaTestToken } from '../../test-support/turnstile-fixture.js';

test('resending a registration link uses a fresh CAPTCHA and leaves the email pending', async ({ page }) => {
  await mockTurnstile(page);
  await page.route('**/runtime-config.json', route => route.fulfill({json:{
    TURNSTILE_MODE:'local', TURNSTILE_SITE_KEY:'1x00000000000000000000AA'
  }}));
  let posted;
  await page.route('**/auth/email-verification/resend', route => {
    posted = route.request().postDataJSON();
    return route.fulfill({status:202,json:{status:'accepted'}});
  });
  await page.goto('./#resend-verification');
  await page.locator('[name=email]').fill('recipient@example.com');
  await expect.poll(() => page.evaluate(() => window.captchaInstances?.at(-1)?.options.action)).toBe('email_verification_request');
  await page.evaluate(token => window.captchaInstances.at(-1).options.callback(token), captchaTestToken);
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('[data-role=recovery-feedback]')).toContainText('Check your email');
  expect(posted).toEqual({email:'recipient@example.com',language:'en',captcha_token:captchaTestToken});
});

test('a limited registration email resend identifies the operation and unlocks after the wait', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('elettra_lang', 'it'));
  await page.clock.install();
  await mockTurnstile(page, { autoPass: true });
  await page.route('**/runtime-config.json', route => route.fulfill({ json: {
    TURNSTILE_MODE: 'local', TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
  } }));
  const email = 'recipient@example.com';
  let requests = 0;
  await page.route('**/auth/email-verification/resend', route => {
    requests++;
    return requests === 1
      ? route.fulfill({ status: 429, headers: { 'Retry-After': '120' }, json: {} })
      : route.fulfill({ status: 202, json: { status: 'accepted' } });
  });
  await page.goto('./#resend-verification');
  await page.locator('[name=email]').fill(email);
  const submit = page.locator('form button[type=submit]');
  const feedback = page.locator('[data-role=recovery-feedback]');
  await submit.click();
  await expect(feedback).toContainText('nuova email di registrazione per ' + email + ' tra');
  await expect(feedback).toContainText('min');
  await expect(submit).toBeDisabled();
  await page.clock.fastForward(121000);
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(feedback).toContainText('Controlla la posta');
  expect(requests).toBe(2);
});
