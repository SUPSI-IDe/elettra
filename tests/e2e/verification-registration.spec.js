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
