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
  const serverErrors = [];
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === origin && response.status() >= 400) {
      const path = url.pathname.replace(/[0-9a-f-]{36}/gi, '{id}');
      if (response.status() >= 500) serverErrors.push([path, response.status()]);
      process.stderr.write('Local test API returned '+response.status()+' for '+path+'\n');
    }
  });
  await page.addInitScript(() => localStorage.setItem('elettra.usageNotice.dismissed.v1','true'));
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.fallback() : route.abort('blockedbyclient'));
  await mockTurnstile(page, {autoPass:true});
  await page.goto(origin+'/elettra/#register');
  await page.locator('#register-display-name').fill('Synthetic Recipient');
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
  await page.getByRole('button',{name:'Transport companies'}).click();
  await expect(page).toHaveURL(/#companies$/);
  const card = page.getByRole('region',{name:'Add company'});
  await card.getByRole('combobox').click();
  await card.locator('[role=option][data-agency-id="'+second+'"]').click();
  await card.getByRole('button',{name:'Add company'}).click();
  await expect(page.getByRole('table',{name:'List'}).locator('tbody tr')).toHaveCount(2);
  const choices = page.locator('#workspace-selector');
  const other = await choices.locator('option').evaluateAll(items=>items.find(i=>!i.selected).value);
  await Promise.all([page.waitForEvent('load'), choices.selectOption(other)]);
  await expect(choices).toHaveValue(other);

  stage = 'opening account settings';
  await page.evaluate(() => localStorage.setItem('elettra_lang', 'it'));
  await page.goto(origin + '/elettra/?lang=it#settings');
  await expect(page.locator('[data-role=current-email]')).toHaveText('journey@example.com');
  await expect(page.getByRole('button', {name:'Invia il link di verifica'})).toBeVisible();
  const replacement = 'journey+replacement@example.com';
  const cases = [
    [replacement, 'wrong', 403, 3, 'La password inserita non è corretta.'],
    ['journey@example.com', password, 409, 2, 'Questo indirizzo email è già in uso.'],
    [replacement, password, 202, 1, 'Riceverai il link di verifica a ' + replacement + '.'],
    ['journey@example.com', password, 409, 0, 'Questo indirizzo email è già in uso.'],
    [replacement, password, 429, 0, 'Hai effettuato troppi tentativi.'],
  ];
  for (const [email, credential, status, remaining, message] of cases) {
    stage = 'email change response ' + status + ' with ' + remaining + ' remaining';
    await page.locator('#settings-new-email').fill(email);
    await page.locator('#settings-email-password').fill(credential);
    const submit = page.getByRole('button', {name:'Invia il link di verifica'});
    await expect(submit).toBeEnabled();
    assert.deepEqual(await submit.evaluate(button =>
      Array.from(button.form.querySelectorAll('input:invalid'), input => [input.name, input.validationMessage])), []);
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === origin + '/auth/email-change/request', {timeout: 15000}),
      submit.click({timeout: 10000}),
    ]);
    assert.equal(response.status(), status);
    assert.equal(await response.headerValue('X-Email-Change-Attempts-Remaining'), String(remaining));
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(message);
    await expect(dialog).toContainText('Tentativi rimasti: ' + remaining + '.');
    if (status === 429) {
      const seconds = Number(await response.headerValue('Retry-After'));
      assert(Number.isInteger(seconds) && seconds > 0 && seconds <= 3600);
      const minutes = Math.ceil(seconds / 60);
      await expect(dialog).toContainText('Riprova tra ' + minutes + (minutes === 1 ? ' minuto.' : ' minuti.'));
    }
    await dialog.getByRole('button', {name:'Chiudi'}).click();
    await expect(page.locator('[data-role=current-email]')).toHaveText('journey@example.com');
  }
  stage = 'email change delivery';
  await expect.poll(async () => {
    const result = await (await fetch(new URL('/api/v1/messages', inbox))).json();
    return result.messages.filter(m => m.To.some(r => r.Address === replacement)).map(m => m.Subject);
  }, {timeout:25000}).toEqual(['Conferma il nuovo indirizzo e-mail Elettra']);
  stage = 'checking API responses for server errors';
  assert.deepEqual(serverErrors, []);
} catch (error) {
  process.stderr.write('Synthetic verification journey failed at '+stage+'\n');
  if (stage.startsWith('email change response')) process.stderr.write(error.message.split('\n').slice(0, 9).join('\n') + '\n');
  process.exitCode = 1;
} finally { await browser.close(); }
