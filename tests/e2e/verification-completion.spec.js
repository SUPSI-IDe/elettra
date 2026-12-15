import { test, expect } from '@playwright/test';
import { translations } from '../../src/i18n/translations.js';
const agency = '33333333-3333-4333-8333-333333333333';

for (const [slug, api] of [['verify-email','email-verification'],['accept-invitation','invitation'],['confirm-email-change','email-change']]) {
  test(slug + ' scrubs the proof and requires explicit confirmation', async ({page}) => {
    const proof = 's'.repeat(43);
    const posts = [];
    await page.route('**/api/v1/agency/agency-options', route => route.fulfill({json:{schema_version:1,
      items:[{id:agency,agency_name:'Alpha',gtfs_agency_id:'A'}]}}));
    await page.route('**/auth/'+api+'/**', route => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().postDataJSON();
      expect(route.request().headers().authorization).toBeUndefined();
      expect(body.token).toBe(proof);
      if (path.endsWith('/confirm') && slug !== 'confirm-email-change') expect(body.full_name).toBe('mrossi');
      posts.push(path);
      return route.fulfill({json:path.endsWith('/context') ?
        {email:'recipient@example.com',full_name:'Recipient',company_id:agency} : {status:'completed'}});
    });
    await page.goto('./#'+slug+'?token='+proof);
    const form=page.locator('[data-form=verification]');
    await expect(form).toBeVisible();
    expect(page.url()).toMatch(new RegExp('#'+slug+'$'));
    expect(posts).toEqual(['/auth/'+api+'/context']);
    await expect(form.locator('[name=email]')).toHaveValue('recipient@example.com');
    const fields = form.locator('fieldset');
    if (slug === 'confirm-email-change') {
      await expect(fields).toBeHidden();
      await expect(form.locator('[name=new_password]')).toBeDisabled();
    } else {
      await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('text-align', 'center');
      await expect(fields).toHaveCSS('border-top-width', '0px');
      const bounds = await form.locator('input, select').evaluateAll(controls =>
        controls.map(control => {
          const { left, right, top, bottom, height } = control.getBoundingClientRect();
          return { left, right, top, bottom, height };
        })
      );
      for (const [index, field] of bounds.entries()) {
        expect(field.height).toBeGreaterThanOrEqual(40);
        expect(Math.abs(field.left - bounds[0].left)).toBeLessThan(2);
        expect(Math.abs(field.right - bounds[0].right)).toBeLessThan(2);
        expect(field.right).toBeLessThanOrEqual(page.viewportSize().width);
        if (index > 0) expect(field.top - bounds[index - 1].bottom).toBeGreaterThan(20);
      }
      const displayName = form.getByLabel('Username', {exact:true});
      await expect(displayName).toHaveValue('Recipient');
      await displayName.fill('  mrossi  ');
      await form.locator('[name=new_password]').fill('Recipient-Pass8!');
      await form.locator('[name=confirm_password]').fill('Recipient-Pass8!');
      if (slug === 'accept-invitation') await expect(form.locator('select')).toBeDisabled();
    }
    await form.locator('[type=submit]').click();
    await expect(form).toBeHidden();
    expect(posts).toEqual(['/auth/'+api+'/context','/auth/'+api+'/confirm']);
    expect(await page.evaluate(() => JSON.stringify([localStorage,sessionStorage,history.state]))).not.toContain(proof);
    if (slug === 'confirm-email-change') {
      await expect(page.locator('[data-role="login-feedback"]')).toHaveText(translations.en['session.email_changed']);
      await expect(page).toHaveURL(/#login$/);
      await page.goto('./#confirm-email-change');
    } else {
      await page.reload();
    }
    await expect(page.locator('[data-role=proof-feedback]')).toContainText('invalid');
    expect(posts).toHaveLength(2);
  });
}

for (const scenario of ['confirmed email change', 'lost email change response']) {
  const lost = scenario === 'lost email change response';
  for (const status of [401, 200, 503]) {
    test(scenario + ' checks the open session before continuing, HTTP ' + status, async ({ page }) => {
      let confirmed = false;
      let holdCheck;
      const checking = new Promise(resolve => { holdCheck = resolve; });
      const user = { id: 'other-user', full_name: 'Test User', email: 'profile@example.com',
        role: 'supervisor', company_id: null };
      await page.addInitScript(() => localStorage.setItem('access_token', 'test-session'));
      await page.route('**/auth/me', route => confirmed ? holdCheck(route) : route.fulfill({ json: user }));
      await page.route('**/auth/email-change/context', route => route.fulfill({ json: { email: 'new@example.com' } }));
      await page.route('**/auth/email-change/confirm', route => {
        confirmed = true;
        return lost ? route.abort('failed') : route.fulfill({ json: { status: 'completed' } });
      });
      await page.goto('./#confirm-email-change?token=' + 's'.repeat(43));
      await expect(page.locator('.user-menu-toggle')).toBeVisible();
      await page.locator('[data-form="verification"] [type=submit]').click();
      const request = await checking;
      await expect(page.locator('.login-footer a')).toBeHidden();
      await expect(page.locator('.home-page')).toHaveCount(0);
      await request.fulfill({ status, json: status === 200 ? user : {} });
      if (status === 401) {
        await expect(page).toHaveURL(/#login$/);
        await expect(page.locator('[data-role="login-feedback"]')).toHaveText(translations.en[lost ? 'verification.change_sign_in' : 'session.email_changed']);
        expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
      } else {
        if (lost) {
          await expect(page.locator('[data-role=proof-feedback]')).toHaveText(translations.en['verification.change_unconfirmed']);
          await expect(page.locator('[data-form=verification] [type=submit]')).toBeEnabled();
        } else if (status === 200) {
          await expect(page.locator('.login-footer a')).toBeVisible();
          await expect(page.locator('.login-footer a')).toHaveText(translations.en['recovery.continue']);
        } else {
          await expect(page.locator('.session-unavailable-page')).toBeVisible();
        }
        expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBe('test-session');
      }
    });
  }
}

for (const failure of ['identity', 'agencies']) {
  test('registration can retry a temporary ' + failure + ' failure without reopening the email', async ({ page }) => {
    const proof = 't'.repeat(43);
    const contextPath = '**/auth/email-verification/context';
    const agenciesPath = '**/api/v1/agency/agency-options';
    let attempts = 0;
    let firstRequest;
    const held = new Promise(resolve => { firstRequest = resolve; });
    const identity = { email: 'recipient@example.com', full_name: 'Recipient', company_id: agency };
    const agencies = { schema_version: 1, items: [{ id: agency, agency_name: 'Alpha', gtfs_agency_id: 'A' }] };
    await page.route(contextPath, route => {
      expect(route.request().postDataJSON().token).toBe(proof);
      if (failure === 'identity' && ++attempts === 1) return firstRequest(route);
      return route.fulfill({ json: identity });
    });
    await page.route(agenciesPath, route => {
      if (failure === 'agencies' && ++attempts === 1) return firstRequest(route);
      return route.fulfill({ json: agencies });
    });

    await page.goto('./#verify-email?token=' + proof);
    const request = await held;
    const status = page.locator('[data-role=proof-feedback]');
    const retry = page.locator('[data-action=retry-proof]');
    await expect(status).toHaveText('Loading…');
    await expect(retry).toBeHidden();
    await request.fulfill({ status: 503, json: {} });
    await expect(status).toContainText('temporarily unavailable');
    await retry.click();
    await expect(page.locator('#proved-email')).toHaveValue(identity.email);
    await expect(page.locator('#proved-password')).toBeVisible();
    await expect(status).toBeHidden();
    await expect(retry).toBeHidden();
    await expect(page.locator('.page-load-error')).toHaveCount(0);
    expect(attempts).toBe(2);
    expect(page.url()).toMatch(/#verify-email$/);
  });
}
