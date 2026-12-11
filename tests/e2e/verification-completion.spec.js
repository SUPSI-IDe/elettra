import { test, expect } from '@playwright/test';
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
    if (slug !== 'confirm-email-change') {
      const displayName = form.getByLabel('Display name', {exact:true});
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
    await page.reload();
    await expect(page.locator('[data-role=proof-feedback]')).toContainText('invalid');
    expect(posts).toHaveLength(2);
  });
}
