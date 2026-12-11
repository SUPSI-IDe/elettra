import { mockTurnstile } from './turnstile-fixture.js';
import { translations } from '../src/i18n/translations.js';

const agencyId = n => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
const agencies = () => Array.from({ length: 125 }, (_, n) => ({ id: agencyId(n), agency_name: `Agency ${n}`, gtfs_agency_id: `CODE-${n}` }));
export function registerAgencyDirectoryTests(test, expect) {
  const states = new WeakMap();
  const input = page => page.locator('#register-agency');
  const choice = (page, n) => page.locator(`[data-role="agency-list"] [data-agency-id="${agencyId(n)}"]`);
  test.beforeEach(async ({ page, context }) => {
    const state = { reads: [], previews: [], unexpected: [], errors: [], items: agencies(), status: 200, headers: {} }; states.set(page, state);
    await context.addCookies([{ name: 'public_fixture', value: 'synthetic-only', url: 'http://127.0.0.1:9010' }]);
    await page.addInitScript(() => { if (window !== window.top) return; localStorage.setItem('elettra_lang', 'en'); localStorage.setItem('elettra.usageNotice.dismissed.v1', 'true'); });
    await mockTurnstile(page, { autoPass: true });
    await page.route('**/runtime-config.json', route => route.fulfill({ json: { CARTO_API_KEY:'test-key', TURNSTILE_MODE:'local', TURNSTILE_SITE_KEY:'1x00000000000000000000AA' } }));
    await page.route('https://basemaps.cartocdn.com/**', route => route.fulfill({ status:204 }));
    await page.route('**/api/v1/**', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.pathname === '/api/v1/version') return route.fulfill({ json: { version: 'test' } });
      if (request.method() === 'GET' && url.pathname === '/api/v1/agency/agency-options' && !url.search) {
        state.reads.push(request.headers()); if(state.gate)await state.gate;
        return route.fulfill({ status:state.status, headers:state.headers, json: state.status !== 200 ? { detail:'PRIVATE-CANARY' } : state.malformed ? {} : { schema_version:1, items:state.items } }).catch(()=>{});
      }
      if (request.method() === 'GET' && url.pathname.endsWith('/network-preview')) {
        state.previews.push(url.pathname);
        return route.fulfill({ status:state.previewFailure ? 503 : 200, json:state.preview || { agency_id:agencyId(124), agency_name:'Agency 124', route_count:0, lines:[] } });
      }
      state.unexpected.push(`${request.method()} ${url.pathname}${url.search}`); return route.fulfill({ status:500, json:{ detail:'Missing deterministic mock' } });
    });
    page.on('pageerror', error => state.errors.push(error.message));
    page.on('requestfailed', request => { if (/ECONNREFUSED|ERR_CONNECTION_REFUSED|ERR_NETWORK_CHANGED/.test(request.failure()?.errorText || '')) state.errors.push(request.url()); });
    state.start = async (ready = true) => { await page.goto('./#register'); await expect(page.locator('.register-form')).toBeVisible(); if(ready)await expect(input(page)).toBeEnabled(); };
  });
  test.afterEach(async ({ page }) => {
    const state = states.get(page); expect(state.unexpected).toEqual([]); expect(state.errors).toEqual([]);
    for (const headers of state.reads) { expect(headers.authorization).toBeUndefined(); expect(headers.cookie).toBeUndefined(); }
  });
  test('one public catalog supports immediate name/code search beyond page 100 and canonical keyboard selection', async ({page}) => {
    const state=states.get(page); await state.start();
    expect(state.reads).toHaveLength(1); expect(state.previews).toHaveLength(0);
    await input(page).fill('CODE-124'); await expect(choice(page,124)).toBeVisible();
    await input(page).press('ArrowDown'); await input(page).press('Enter');
    await expect(page.locator('#register-agency-id')).toHaveValue(agencyId(124));
    await expect(input(page)).toHaveValue('Agency 124'); await expect(page.locator('[data-role="agency-network-preview"]')).toHaveAttribute('data-state','empty');
    await input(page).fill('Agency 123'); await expect(choice(page,123)).toBeVisible(); await expect(page.locator('#register-agency-id')).toHaveValue('');
    await expect(page.locator('[data-role="agency-network-preview"]')).toHaveAttribute('data-state','idle');
    await input(page).fill('not-an-agency'); await expect(page.locator('[data-role="agency-list"]')).toHaveText(translations.en['register.no_agencies']);
    await input(page).press('Escape'); await page.locator('#register-display-name').focus(); await expect(input(page)).toHaveValue('');
    expect(state.reads).toHaveLength(1); expect(state.previews).toHaveLength(1);
  });
  test('returning from login reuses the public catalog without another request', async ({page}) => {
    const state=states.get(page); await state.start();
    await page.goto('./#login'); await expect(page.locator('.login-page')).toBeVisible(); await state.start();
    await input(page).fill('CODE-124'); await expect(choice(page,124)).toBeVisible(); expect(state.reads).toHaveLength(1);
  });
  test('navigation during a delayed catalog leaves no stale UI and the next view reuses the shared fill', async ({page}) => {
    const state=states.get(page); let release; state.gate=new Promise(resolve=>{release=resolve;});
    await state.start(false); await expect(input(page)).toBeDisabled();
    await page.locator('.language-select').selectOption('it'); await expect(input(page)).toBeDisabled();
    await page.goto('./#login'); await expect(page.locator('.login-page')).toBeVisible(); release(); state.gate=null;
    await state.start(); await expect(page.locator('[data-role="agency-directory-status"]')).toBeHidden(); expect(state.reads).toHaveLength(1);
  });
  for(const kind of ['server','malformed'])test(`${kind} failure offers translated retry, preserves entered fields and never pretends the directory is empty`, async ({page}) => {
    const state=states.get(page); state.status=kind==='server'?503:200; state.malformed=kind==='malformed';
    await state.start(false); await page.locator('#register-display-name').fill('Ada');
    const retry=page.locator('[data-role="agency-directory-retry"]'); await expect(retry).toBeEnabled(); await expect(input(page)).toBeDisabled();
    for(const lang of ['en','it','fr','de']) {
      await page.locator('.language-select').selectOption(lang);
      await expect(page.locator('[data-role="agency-directory-message"]')).toHaveText(translations[lang]['register.agency_load_error']);
      await expect(retry).toHaveText(translations[lang]['register.agency_retry']); await expect(input(page)).toBeDisabled();
    }
    expect(await page.locator('body').innerText()).not.toContain('PRIVATE-CANARY');
    state.status=200;state.malformed=false; await retry.click();await expect(input(page)).toBeEnabled();
    await expect(page.locator('#register-display-name')).toHaveValue('Ada');await expect(page.locator('[data-role="agency-directory-status"]')).toBeHidden();expect(state.reads).toHaveLength(2);
  });
  test('429 waits for Retry-After without automatic retries before enabling manual retry', async ({page}) => {
    const state=states.get(page); state.status=429; state.headers={'Retry-After':'2'};
    await page.clock.install({time:new Date('2026-12-01T12:00:00Z')}); await state.start(false);
    const retry=page.locator('[data-role="agency-directory-retry"]');await expect(retry).toBeVisible();await expect(retry).toBeDisabled();
    await expect(page.locator('[data-role="agency-directory-message"]')).toContainText('2 seconds');
    await page.clock.fastForward(1100);await expect(retry).toBeDisabled();expect(state.reads).toHaveLength(1);
    await page.clock.fastForward(1000);await expect(retry).toBeEnabled();expect(state.reads).toHaveLength(1);
    state.status=200;state.headers={};await retry.click();await expect(input(page)).toBeEnabled();expect(state.reads).toHaveLength(2);
  });
  test('preview errors preserve the chosen agency and agency names/route labels render only as text', async ({page}) => {
    const state=states.get(page), name='<img src=x onerror="window.agencyXss=true">';
    state.items=[{id:agencyId(124),agency_name:name,gtfs_agency_id:'LITERAL'}];state.previewFailure=true;await state.start();
    await input(page).fill('LITERAL');await expect(choice(page,124)).toHaveText(name);await expect(choice(page,124).locator('img')).toHaveCount(0);await choice(page,124).click();
    await expect(page.locator('[data-role="agency-network-preview"]')).toHaveAttribute('data-state','error');
    await expect(page.locator('#register-agency-id')).toHaveValue(agencyId(124));
    state.previewFailure=false;state.preview={agency_id:agencyId(124),agency_name:name,route_count:1,lines:[{label:name,color:'007f86',points:[{lat:46.1,lon:8.9},{lat:46.2,lon:9.0}]}]};
    await input(page).fill('LITERAL');await choice(page,124).click();await expect(page.locator('[data-role="agency-network-preview"]')).toHaveAttribute('data-state','ready');
    await page.locator('path.leaflet-interactive').dispatchEvent('mouseover');
    await expect(page.locator('.leaflet-tooltip img')).toHaveCount(0);expect(await page.evaluate(()=>window.agencyXss)).toBeUndefined();expect(state.reads).toHaveLength(1);
  });
}
