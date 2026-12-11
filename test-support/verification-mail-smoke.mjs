// Only the disposable backend/SMTP runner starts this probe. Never print a proof.
import { strict as assert } from 'node:assert';
import { chromium, expect } from '@playwright/test';
import { mockTurnstile } from './turnstile-fixture.js';
const [origin, initial, second] = process.argv.slice(2);
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const inbox = new URL('http://127.0.0.1:' + Number(process.env.VERIFICATION_TEST_INBOX_PORT));
const browser = await chromium.launch();
let stage = 'registration';
try {
  const page = await browser.newPage();
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === origin && response.status() >= 400) {
      const path = url.pathname.replace(/[0-9a-f-]{36}/gi, '{id}');
      process.stderr.write('Local test API returned '+response.status()+' for '+path+'\n');
    }
  });
  await page.addInitScript(() => localStorage.setItem('elettra.usageNotice.dismissed.v1','true'));
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.fallback() : route.abort('blockedbyclient'));
  await mockTurnstile(page, {autoPass:true});
  await page.goto(origin+'/elettra/#register');
  await page.locator('#register-first-name').fill('Synthetic');
  await page.locator('#register-last-name').fill('Recipient');
  await page.locator('#register-email').fill('journey@example.com');
  await page.locator('#register-agency').fill('Original');
  await page.locator('[data-role=agency-list] .autocomplete-item').first().click();
  await page.locator('[data-action=submit-register]').click();
  stage = 'signup receipt';
  await expect(page.locator('[data-role=register-feedback]')).toContainText('Check your email');
  stage = 'local mail';
  let id;
  await expect.poll(async () => {
    const result = await (await fetch(new URL('/api/v1/messages', inbox))).json();
    id = result.messages.find(m => m.To.some(r => r.Address === 'journey@example.com'))?.ID;
    return Boolean(id);
  },{ timeout:25000 }).toBe(true);
  const mail = await (await fetch(new URL('/api/v1/message/'+id, inbox))).json();
  const link = mail.Text.match(/https?:\/\/[^\s<>]+#verify-email\?token=[A-Za-z0-9_-]{43}/)?.[0];
  assert(link && new URL(link).origin === origin);
  stage = 'confirmation';
  await page.goto(link);
  const form = page.locator('[data-form=verification]');
  await expect(form).toBeVisible();
  assert.equal(new URL(page.url()).hash, '#verify-email');
  await form.locator('[name=company_id]').selectOption(initial);
  const password = 'Journey-Mail!8Qr';
  await form.locator('[name=new_password]').fill(password);
  await form.locator('[name=confirm_password]').fill(password);
  await form.getByRole('button').click();
  await expect(page.locator('[data-role=proof-feedback]')).toContainText('account is ready');
  stage = 'login and second workspace';
  await page.goto(origin+'/elettra/#login');
  await page.locator('#login-email').fill('journey@example.com');
  await page.locator('#login-password').fill(password);
  await page.locator('[data-action=submit-login]').click();
  await expect(page.locator('#workspace-selector')).toBeVisible();
  await page.locator('.user-menu-toggle').click();
  await page.getByRole('button',{name:'My companies'}).click();
  await expect(page).toHaveURL(/#companies$/);
  const card = page.getByRole('region',{name:'Add company'});
  await card.getByRole('combobox').click();
  await card.locator('[role=option][data-agency-id="'+second+'"]').click();
  await card.getByRole('button',{name:'Add company'}).click();
  await expect(page.getByRole('table',{name:'Linked companies'}).locator('tbody tr')).toHaveCount(2);
  const choices = page.locator('#workspace-selector');
  const other = await choices.locator('option').evaluateAll(items=>items.find(i=>!i.selected).value);
  await Promise.all([page.waitForEvent('load'), choices.selectOption(other)]);
  await expect(choices).toHaveValue(other);
} catch {
  process.stderr.write('Synthetic verification journey failed at '+stage+'\n');
  process.exitCode = 1;
} finally { await browser.close(); }
