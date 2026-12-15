// Exercise the development widget without submitting a form or sending mail.
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { TURNSTILE_TEST_SITE_KEY } from '../src/config/turnstile.js';

const origin = 'http://localhost:55558';
const response = await fetch(origin + '/elettra/runtime-config.json', {redirect: 'error'});
assert.equal(response.status, 200);
const config = await response.json();
assert(['development', 'local'].includes(config.TURNSTILE_MODE));
assert.equal(config.TURNSTILE_SITE_KEY, TURNSTILE_TEST_SITE_KEY);
const browser = await chromium.launch();
try {
  for (const slug of ['register', 'forgot-password', 'resend-verification']) {
    const page = await browser.newPage();
    try {
      await page.goto(origin + '/elettra/#' + slug);
      await expect(page.locator('[data-role=captcha]')).toHaveAttribute('data-state', 'verified', {timeout: 45000});
      assert.equal(new URL(page.url()).origin, origin);
      console.log(slug + ': widget di development verificato');
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
