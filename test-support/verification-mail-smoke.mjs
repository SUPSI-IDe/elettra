// Only the disposable backend/SMTP runner starts this probe. Never print a proof.
import { strict as assert } from 'node:assert';
import { chromium, expect } from '@playwright/test';
import { mockTurnstile } from './turnstile-fixture.js';
const [origin, initial, second] = process.argv.slice(2);
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const inbox = new URL('http://127.0.0.1:' + Number(process.env.VERIFICATION_TEST_INBOX_PORT));
async function deliveredMail(address, subject) {
  let match;
  await expect.poll(async () => {
    const list = await (await fetch(new URL('/api/v1/messages', inbox))).json();
    const messages = list.messages.filter(m => m.To.some(r => r.Address === address) && (!subject || m.Subject === subject));
    match = messages[0];
    return messages.length;
  }, {timeout:25000}).toBe(1);
  return (await fetch(new URL('/api/v1/message/' + match.ID, inbox))).json();
}
const browser = await chromium.launch();
let stage = 'registration';
try {
  const context = await browser.newContext();
  const page = await context.newPage();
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
  const liveTurnstile = process.env.VERIFICATION_LIVE_TURNSTILE === '1';
  const permittedOrigins = new Set([origin]);
  if (liveTurnstile) permittedOrigins.add('https://challenges.cloudflare.com');
  await page.route('**/*', route => permittedOrigins.has(new URL(route.request().url()).origin)
    ? route.fallback() : route.abort('blockedbyclient'));
  if (!liveTurnstile) await mockTurnstile(page, {autoPass:true});
  await page.goto(origin+'/elettra/#register');
  await page.locator('#register-display-name').fill('Synthetic Recipient');
  await page.locator('#register-email').fill('journey@example.com');
  await page.locator('#register-agency').fill('Original');
  await page.locator('[data-role=agency-list] .autocomplete-item').first().click();
  await page.locator('[data-action=submit-register]').click();
  stage = 'signup receipt';
  await expect(page.locator('[data-role=register-feedback]')).toContainText('Check your email');
  stage = 'local mail';
  const mail = await deliveredMail('journey@example.com');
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
  // Use the browser for all attempts, including the password edit after the widget turns green.
  await page.locator('#login-password').fill('Synthetic wrong password');
  const signInButton = page.locator('[data-action=submit-login]');
  for (let attempt = 1; attempt <= 3; attempt++) {
    const [failure] = await Promise.all([
      page.waitForResponse(r => r.url() === origin + '/auth/login'),
      signInButton.click(),
    ]);
    assert.equal(failure.status(), 401);
    assert.equal((await failure.json()).detail.captcha_required, attempt === 3);
  }
  await expect(page.locator('[data-role=login-captcha] [data-role=captcha]'))
    .toHaveAttribute('data-state', 'verified', {timeout:30000});
  await page.locator('#login-password').fill(password);
  const [signin] = await Promise.all([
    page.waitForResponse(r => r.url() === origin + '/auth/login'),
    signInButton.click(),
  ]);
  assert.equal(signin.status(), 200);
  await expect(page.locator('#workspace-selector')).toBeVisible({timeout:15000});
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
  const changeMail = await deliveredMail(replacement, 'Conferma il nuovo indirizzo e-mail Elettra');
  const changeLink = changeMail.Text.match(/https?:\/\/[^\s<>]+#confirm-email-change\?token=[A-Za-z0-9_-]{43}/)?.[0];
  assert(changeLink && new URL(changeLink).origin === origin);
  stage = 'confirming the new address in a second tab';
  const confirmation = await context.newPage();
  await confirmation.goto(changeLink);
  const changeForm = confirmation.locator('[data-form=verification]');
  await expect(changeForm.locator('[name=email]')).toHaveValue(replacement);
  stage = 'loading the active session in the confirmation tab';
  await expect(confirmation.locator('.user-menu-toggle')).toBeVisible();
  await expect(confirmation).toHaveURL(origin + '/elettra/#confirm-email-change');
  // Exercise a lost acknowledgement only after the real API has committed the change.
  const dropChangeResponse = process.env.VERIFICATION_TEST_DROP_CHANGE_RESPONSE === '1';
  if (dropChangeResponse) {
    await confirmation.route('**/auth/email-change/confirm', async route => {
      const response = await route.fetch({ maxRetries: 0 });
      assert.equal(response.status(), 200);
      assert.deepEqual(await response.json(), {status:'completed'});
      await response.dispose();
      await route.abort('failed');
    }, {times:1});
  }
  stage = 'submitting the email confirmation';
  await changeForm.locator('[type=submit]').click();
  stage = 'showing the login with the email change notice';
  await expect(confirmation.locator('[data-role=login-feedback]')).toHaveText(
    dropChangeResponse ? 'Accedi di nuovo. Se il cambio è avvenuto, usa il nuovo indirizzo email.'
      : 'L’indirizzo email è stato aggiornato. Accedi di nuovo con il nuovo indirizzo.');
  await expect(confirmation).toHaveURL(origin + '/elettra/#login');
  stage = 'synchronizing the original tab';
  await expect(page.locator('[data-form=login]')).toBeVisible();
  stage = 'signing in after the address change';
  await confirmation.locator('#login-email').fill('journey@example.com');
  await confirmation.locator('#login-password').fill(password);
  await confirmation.locator('[data-action=submit-login]').click();
  await expect(confirmation.locator('[data-role=login-feedback]')).toContainText('Verifica le tue credenziali');
  await confirmation.locator('#login-email').fill(replacement);
  await confirmation.locator('[data-action=submit-login]').click();
  await expect(confirmation.locator('.home-page')).toBeVisible();
  await expect(confirmation.locator('#workspace-selector option')).toHaveCount(2);
  const notice = await deliveredMail('journey@example.com', 'Indirizzo e-mail Elettra modificato');
  assert(!notice.Text.includes('#confirm-email-change') && !notice.HTML.includes('#confirm-email-change'));
  stage = 'checking API responses for server errors';
  assert.deepEqual(serverErrors, []);
} catch (error) {
  process.stderr.write('Synthetic verification journey failed at '+stage+'\n');
  const diagnostic = error.message.replace(/([?&]token=)[^\s\x22<>]+/gi, '$1[redacted]').replace(/[A-Za-z0-9_-]{43,}/g, '[redacted]');
  process.stderr.write(diagnostic.split('\n').slice(0, 12).join('\n') + '\n');
  process.exitCode = 1;
} finally { await browser.close(); }
