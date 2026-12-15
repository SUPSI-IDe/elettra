import { translations } from '../src/i18n/translations.js';

const agency = { id: '33333333-3333-4333-8333-333333333333', agency_name: 'Example', gtfs_agency_id: 'EX' };
const email = 'recipient@example.com';
const password = 'Example-Recipient!42';
const routes = [
  ['verify-email', 'email-verification'],
  ['accept-invitation', 'invitation'],
  ['confirm-email-change', 'email-change'],
];

export function registerVerificationProofTests(test, expect) {
  test('a lost email change response followed by a used link explains how to sign in', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('elettra_lang', 'it'));
    await page.route('**/auth/email-change/context', route => route.fulfill({ json: { email } }));
    let attempts = 0;
    await page.route('**/auth/email-change/confirm', route => {
      attempts++;
      if (attempts === 1) return route.abort('failed');
      return route.fulfill({ status: 400, json: { detail: { code: 'email_verification_invalid' } } });
    });
    await page.goto('./#confirm-email-change?token=' + 'q'.repeat(43));
    const submit = page.locator('[data-form=verification] [type=submit]');
    const feedback = page.locator('[data-role=proof-feedback]');
    await submit.click();
    await expect(feedback).toHaveText(translations.it['verification.change_unconfirmed']);
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(feedback).toContainText('prova ad accedere con il nuovo indirizzo email');
    await expect(submit).toBeHidden();
    await page.locator('.login-footer a').click();
    await expect(page.locator('[data-form=login]')).toBeVisible();
    expect(attempts).toBe(2);
  });
  for (const [slug, api] of routes) {
    const accountForm = slug !== 'confirm-email-change';
    if (accountForm) {
      test(slug + ' refreshes a catalogue missing the expected agency on retry', async ({ page }) => {
        const proof = 'p'.repeat(43);
        const otherAgency = { ...agency, id: '11111111-1111-4111-8111-111111111111' };
        let reads = 0;
        await page.route('**/api/v1/agency/agency-options', route => {
          reads++;
          return route.fulfill({ json: { schema_version: 1, items: reads === 1 ? [otherAgency] : [agency] } });
        });
        await page.route('**/auth/' + api + '/context', route => route.fulfill({
          json: { email, full_name: 'Recipient', company_id: agency.id },
        }));
        await page.route('**/auth/' + api + '/confirm', route => {
          expect(route.request().postDataJSON().company_id).toBe(agency.id);
          return route.fulfill({ json: { status: 'completed' } });
        });
        await page.goto('./#' + slug + '?token=' + proof);
        const form = page.locator('[data-form=verification]');
        await expect(form).toBeHidden();
        await page.locator('[data-action=retry-proof]').click();
        await expect(form).toBeVisible();
        await expect(form.locator('[name=company_id]')).toHaveValue(agency.id);
        expect(reads).toBe(2);
        await form.locator('[name=new_password]').fill(password);
        await form.locator('[name=confirm_password]').fill(password);
        await form.locator('[type=submit]').click();
        await expect(page.locator('[data-role=proof-feedback]')).toHaveText(translations.en['verification.completed']);
      });
    }
    for (const failure of ['expired', 'temporary']) {
      test(slug + ' handles ' + failure + ' failure between opening and confirming', async ({ page }) => {
        const proof = 'q'.repeat(43);
        const identity = { email, full_name: 'Recipient', company_id: agency.id };
        await page.addInitScript(() => localStorage.setItem('elettra_lang', 'it'));
        await page.route('**/api/v1/agency/agency-options', route => route.fulfill({ json: { schema_version: 1, items: [agency] } }));
        await page.route('**/auth/' + api + '/context', route => route.fulfill({ json: identity }));
        let attempts = 0;
        let hold;
        const pending = new Promise(resolve => { hold = resolve; });
        await page.route('**/auth/' + api + '/confirm', route => {
          const body = route.request().postDataJSON();
          expect(body.token).toBe(proof);
          expect(route.request().headers().authorization).toBeUndefined();
          if (accountForm) {
            expect(body.new_password === password && body.confirm_password === password).toBe(true);
          }
          attempts++;
          if (attempts === 1) return hold(route);
          return route.fulfill({ json: { status: 'completed' } });
        });
        await page.goto('./#' + slug + '?token=' + proof);
        const form = page.locator('[data-form="verification"]');
        const feedback = page.locator('[data-role="proof-feedback"]');
        const submit = form.locator('[type="submit"]');
        await expect(form.locator('[name=email]')).toHaveValue(email);
        if (accountForm) {
          await expect(form.getByLabel('Azienda di trasporto', { exact: true })).toHaveValue(agency.id);
          await form.locator('[name=new_password]').fill(password);
          await form.locator('[name=confirm_password]').fill(password + 'x');
          await submit.click();
          await expect(feedback).toHaveText(translations.it['recovery.mismatch']);
          expect(attempts).toBe(0);
          await form.locator('[name=confirm_password]').fill(password);
        }
        await submit.click();
        const request = await pending;
        await expect(submit).toBeDisabled();
        if (failure === 'expired') {
          await request.fulfill({ status: 400, json: { detail: { code: 'email_verification_invalid' } } });
          await expect(feedback).toHaveText(translations.it[accountForm ? 'recovery.invalid' : 'verification.change_link_invalid']);
          await expect(form).toBeHidden();
          await expect(page.locator('[data-action=retry-proof]')).toBeHidden();
          expect(attempts).toBe(1);
        } else {
          await request.fulfill({ status: 503, json: {} });
          await expect(feedback).toHaveText(translations.it[accountForm ? 'verification.unavailable' : 'verification.change_unconfirmed']);
          await expect(submit).toBeEnabled();
          await submit.click();
          if (accountForm) await expect(feedback).toHaveText(translations.it['verification.completed']);
          else await expect(page.locator('[data-role=login-feedback]')).toHaveText(translations.it['session.email_changed']);
          expect(attempts).toBe(2);
        }
      });
    }
  }
}
