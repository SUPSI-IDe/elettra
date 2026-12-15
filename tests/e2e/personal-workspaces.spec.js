import { expect, test } from '@playwright/test';

// Each scenario exercises real document reloads through the Vite module graph.
test.describe.configure({ timeout: 90000 });

const first = { id:'10000000-0000-4000-a000-000000000001', agency_id:'20000000-0000-4000-a000-000000000001',agency_name:'Alpha Transit' };
const second = { id:'10000000-0000-4000-a000-000000000002',agency_id:'20000000-0000-4000-a000-000000000002',agency_name:'Beta Transit' };
const third = { id:'10000000-0000-4000-a000-000000000003',agency_id:'20000000-0000-4000-a000-000000000003',agency_name:'Gamma Transit' };
const user = {id:'account-one',email:'user@example.test',full_name:'Test Analyst',company_id:first.agency_id,role:'analyst'};

async function setup(context) {
  const state = { user:{...user}, items:[first,second], preferred:first.id, status:200, preferenceStatus:204,
    catalogStatus:200, addStatus:200, additions:[], requests:[], unexpected:[] };
  await context.addInitScript(() => {
    if (location.protocol === 'http:' && !localStorage.getItem('seeded')) {
      localStorage.setItem('access_token','workspace-token');
      localStorage.setItem('seeded','1');
      localStorage.setItem('elettra.usageNotice.dismissed.v1','true');
    }
  });
  await context.route('**/runtime-config.json', route => route.fulfill({json:{PERSONAL_WORKSPACES_ENABLED:true}}));
  await context.route('**/auth/me', route => route.fulfill({json:state.user}));
  await context.route('**/api/v1/**', route => {
    const request=route.request(), path=new URL(request.url()).pathname;
    const header=request.headers()['x-workspace-id'];
    state.requests.push({path, header});
    if(path==='/api/v1/version') return route.fulfill({json:{version:'test'}});
    if(path==='/api/v1/workspaces/removal') return route.fulfill({json:{
      workspaces:state.items.map(item=>({workspace_id:item.id,removable:state.items.length>1,
        reasons:state.items.length>1?[]:['last_workspace']}))}});
    if(path==='/api/v1/workspaces' && request.method()==='GET') return route.fulfill({status:state.status,
      json:{workspaces:state.items,default_workspace_id:state.preferred}});
    if(path==='/api/v1/agency/agency-options') return route.fulfill({ status:state.catalogStatus,
      json:{schema_version:1,items:[first,second,third].map((x,i)=>({id:x.agency_id,agency_name:x.agency_name,gtfs_agency_id:'GTFS'+i}))}});
    if(path==='/api/v1/agency/agencies/'+third.agency_id+'/network-preview') return route.fulfill({json:{
      agency_id:third.agency_id, agency_name:third.agency_name, lines:[],
    }});
    if(path==='/api/v1/workspaces' && request.method()==='POST') {
      state.additions.push({ body:request.postDataJSON(), auth:request.headers().authorization, header });
      if(state.addStatus===200 && !state.items.includes(third)) state.items.push(third);
      return route.fulfill({status:state.addStatus,json:third});
    }
    if(path.startsWith('/api/v1/workspaces/preference/')) {
      if (state.preferenceStatus===204) state.preferred=path.split('/').pop();
      return route.fulfill({status:state.preferenceStatus});
    }
    if(path==='/api/v1/user/buses/') return route.fulfill({json:[{name:header===first.id?'Alpha bus':'Beta bus'}]});
    state.unexpected.push(path);
    return route.fulfill({status:500});
  });
  return state;
}

test('two tabs keep independent company requests and caches across a switch and reload',async({page,context})=>{
  const state=await setup(context);
  const other=await context.newPage();
  await Promise.all([page.goto('./#home'),other.goto('./#home')]);
  const selector=page.getByRole('combobox',{name:'Active company'});
  await expect(selector).toHaveValue(first.id);
  await expect(other.locator('#workspace-selector')).toHaveValue(first.id);
  const getBuses=p=>p.evaluate(async()=>{
    const response=await fetch('/api/v1/user/buses/',{headers:{Authorization:'Bearer workspace-token'}});
    return (await response.json())[0].name;
  });
  await page.evaluate(async () => {
    const store = await import('/elettra/src/store.js');
    store.setOwnedBuses([{id:'private',name:'Alpha bus'}]);
  });
  await Promise.all([page.waitForEvent('load'), selector.selectOption(second.id)]);
  await expect.poll(()=>state.preferred).toBe(second.id);
  await expect(selector).toHaveValue(second.id, {timeout:15000});
  expect(await page.evaluate(async () => (await import('/elettra/src/store.js')).getOwnedBuses())).toEqual([]);
  await expect.poll(()=>getBuses(page)).toBe('Beta bus');
  await expect(other.locator('#workspace-selector')).toHaveValue(first.id);
  expect(await getBuses(other)).toBe('Alpha bus');
  await other.reload();
  await expect(other.locator('#workspace-selector')).toHaveValue(first.id);
  const fresh=await context.newPage();
  await fresh.goto('./#home');
  await expect(fresh.locator('#workspace-selector')).toHaveValue(second.id);
  expect(state.requests.filter(r=>r.path.includes('/workspaces')).every(r=>!r.header)).toBeTruthy();
  expect(state.unexpected).toEqual([]);
});

test('cancel keeps a profile draft and a failed switch leaves the original company usable',async({page,context})=>{
  const state=await setup(context);
  await page.goto('./#settings');
  await page.locator('#settings-name').fill('Unsaved name');
  const selector=page.locator('#workspace-selector');
  page.once('dialog',dialog=>dialog.dismiss());
  await selector.selectOption(second.id);
  await expect(selector).toHaveValue(first.id);
  await expect(page.locator('#settings-name')).toHaveValue('Unsaved name');
  expect(state.requests.some(row=>row.path.includes('/preference/'))).toBeFalsy();
  state.preferenceStatus=503;
  page.once('dialog',dialog=>dialog.accept());
  await selector.selectOption(second.id);
  await expect(page.locator('[data-role="workspace-error"]')).toBeVisible();
  await expect(selector).toHaveValue(first.id);
  await expect(page.locator('#settings-name')).toHaveValue('Unsaved name');
  state.preferenceStatus=204;
  page.once('dialog',dialog=>dialog.accept());
  await Promise.all([page.waitForEvent('load'), selector.selectOption(second.id)]);
  await expect(page.locator('#settings-name')).toHaveValue(user.full_name);
  await expect(selector).toHaveValue(second.id);
  expect(state.unexpected).toEqual([]);
});

test('the language selected while companies load also applies to the first private view', async ({ page, context }) => {
  const state = await setup(context);
  let onDirectoryRequest;
  const pendingDirectory = new Promise(resolve => { onDirectoryRequest = resolve; });
  await page.route('**/api/v1/workspaces', route => { onDirectoryRequest(route); });
  await page.goto('./#home', { waitUntil: 'commit' });
  const route = await pendingDirectory;
  await page.locator('.language-select').selectOption('it');
  await expect(page.locator('html')).toHaveAttribute('lang', 'it');
  await route.fulfill({ json: { workspaces: state.items, default_workspace_id: state.preferred } });
  await expect(page.locator('#workspace-selector')).toHaveValue(first.id);
  await expect(page.locator('.home-page [data-i18n]').first()).toHaveText('Il tuo spazio di lavoro');
});

test('unavailable workspace directory blocks business views while preserving the login',async({page,context})=>{
  const state=await setup(context);
  state.status=503;
  await page.goto('./#buses');
  await expect(page).toHaveURL(/#session-unavailable$/);
  expect(await page.evaluate(()=>localStorage.getItem('access_token'))).toBe('workspace-token');
  expect(state.requests.some(row=>row.path.includes('/user/'))).toBeFalsy();
  expect(state.unexpected).toEqual([]);
});


for (const eventName of ['focus', 'visibilitychange']) {
  test(`account settings stay accessible after a workspace check on ${eventName}`, async ({ page, context }) => {
    const state = await setup(context);
    await page.goto('./#companies');
    await expect(page.locator('#settings-add-company')).toBeVisible();
    // Wait for the refreshed directory to reach the UI before using the account menu.
    state.items = [{...first, agency_name: 'Updated transit name'}, second];
    state.user = {...state.user, full_name: 'Updated account name'};
    await page.evaluate(name => {
      const target = name === 'focus' ? window : document;
      target.dispatchEvent(new Event(name));
    }, eventName);
    await expect(page.locator('#workspace-selector option:checked')).toHaveText('Updated transit name');
    await page.locator('.user-menu-toggle').click();
    await page.locator('[data-action="account-settings"]').click();
    await expect(page).toHaveURL(/#settings$/);
    await expect(page.locator('#settings-name')).toHaveValue('Updated account name');
    await expect(page.locator('.user-name')).toHaveText('Updated account name');
    await expect(page.locator('.session-unavailable-page')).toHaveCount(0);
    expect(state.unexpected).toEqual([]);
  });
}

test('Account settings show name, verified email change and password in order', async ({page,context}) => {
  const state = await setup(context);
  const company = { ...first, agency_name: 'Lugano-Ponte Tresa Ersatzverkehr' };
  state.items = [company];
  await page.goto('./#settings');
  const profile = page.getByRole('region',{name:'Username',exact:true});
  const password = page.getByRole('region',{name:'Change password',exact:true});
  const email = page.getByRole('region',{name:/^Change email address/});
  await expect(page.getByRole('table',{name:'List'})).toHaveCount(0);
  await expect(profile.getByRole('textbox')).toHaveCount(1);
  await expect(profile.getByLabel('Username',{exact:true})).toHaveValue(state.user.full_name);
  await expect(email.getByText(state.user.email,{exact:true})).toBeVisible();
  await expect(page.locator('input[type=email]')).toHaveCount(1);
  const selector = page.getByRole('combobox',{name:'Active company'});
  const nameFits = await selector.evaluate(select => {
    const context = document.createElement('canvas').getContext('2d');
    context.font = getComputedStyle(select).font;
    return context.measureText(select.selectedOptions[0].text).width + 24 <= select.clientWidth;
  });
  expect(nameFits).toBe(true);
  const verify = email.getByRole('button',{name:'Send verification link'});
  await expect(verify).toBeVisible();
  const color = button => button.evaluate(el => getComputedStyle(el).backgroundColor);
  const save = profile.getByRole('button',{name:'Edit'});
  await expect(save).toBeEnabled();
  await expect.poll(async () => (await color(verify)) === (await color(save))).toBe(true);
  expect(await color(verify)).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\)|rgb\(255, 255, 255\))$/);
  const [profileBox,emailBox,passwordBox] = await Promise.all([profile.boundingBox(),email.boundingBox(),password.boundingBox()]);
  expect(emailBox.y).toBeGreaterThanOrEqual(profileBox.y+profileBox.height);
  expect(passwordBox.y).toBeGreaterThanOrEqual(emailBox.y+emailBox.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(state.unexpected).toEqual([]);
});

test('Saving a name and requesting an email change use independent forms', async ({page,context}) => {
  const state = await setup(context);
  const names = [], changes = [];
  await page.route('**/auth/me', route => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      names.push(body);
      state.user.full_name = body.full_name;
    }
    return route.fulfill({json: state.user});
  });
  await page.route('**/auth/email-change/request', route => {
    changes.push(route.request().postDataJSON());
    return route.fulfill({status:202,json:{status:'accepted'}});
  });
  await page.goto('./#settings');
  const profile = page.getByRole('region', {name:'Username',exact:true});
  const email = page.getByRole('region', {name:/^Change email address/});
  await profile.getByLabel('Username', {exact:true}).fill('Updated name');
  await profile.getByRole('button', {name:'Edit'}).click();
  await expect(page.locator('.user-name')).toHaveText('Updated name');
  expect(names).toEqual([{full_name:'Updated name'}]);
  expect(changes).toEqual([]);
  await expect(email.locator('[data-role=current-email]')).toHaveText(user.email);
  await email.getByLabel('New email address').fill('new@example.test');
  await email.getByLabel('Current password').fill('test-password');
  await email.getByRole('button', {name:'Send verification link'}).click();
  await expect(email.getByRole('status')).toHaveText(/.+/);
  expect(changes).toEqual([{email:'new@example.test',current_password:'test-password',language:'en'}]);
  await expect(email.getByLabel('New email address')).toHaveValue('');
  await expect(email.locator('[data-role=current-email]')).toHaveText(user.email);
  expect(names).toHaveLength(1);
  expect(state.unexpected).toEqual([]);
});

test('The user menu opens Transport companies, adds a personal company, handles a retry and preserves the active workspace',async({page,context})=>{
  const state=await setup(context);
  state.user.role='viewer';
  state.catalogStatus=503;
  await page.goto('./#settings');
  await expect(page.locator('#settings-name')).toBeEnabled();
  await expect(page.getByRole('link',{name:'Manage companies'})).toHaveCount(0);
  await expect(page.locator('#settings-add-company')).toHaveCount(0);
  await page.getByText(state.user.full_name, {exact:true}).click();
  await expect(page.locator('.user-menu-dropdown')).not.toContainText(state.user.email);
  const trigger = await page.locator('.user-menu-toggle').boundingBox();
  const dropdown = await page.locator('.user-menu-dropdown').boundingBox();
  expect(Math.abs(dropdown.width - trigger.width)).toBeLessThan(1);
  expect(Math.abs(dropdown.x - trigger.x)).toBeLessThan(1);
  const entry=page.getByRole('button',{name:'Transport companies',exact:true});
  await expect(page.locator('[data-action=account-settings] + [data-action=my-companies]')).toBeVisible();
  await entry.click();
  await expect(page).toHaveURL(/#companies$/);
  const card=page.getByRole('region',{name:'Add company'});
  await expect(page.getByRole('heading',{name:'List',level:2})).toBeVisible();
  const rows=page.getByRole('table',{name:'List'}).locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Alpha Transit');
  await expect(card.locator('[data-role=agency-directory-message]')).toContainText('temporarily unavailable');
  state.catalogStatus=200;
  await card.getByRole('button',{name:'Try again'}).click();
  const select=card.getByRole('combobox',{name:'Company to add'});
  await expect(select).toBeEnabled();
  await select.fill('Alpha');
  await expect(card.getByRole('option')).toHaveCount(0);
  const add=card.getByRole('button',{name:'Add company'});
  await expect(add).toBeDisabled();
  await select.fill('gtfs2');
  const suggestion = card.getByRole('option');
  await expect(suggestion).toHaveText(['Gamma Transit']);
  await expect(suggestion).toHaveAccessibleDescription('');
  expect(await suggestion.evaluate(el => getComputedStyle(el, '::after').content)).toBe('none');
  await select.press('ArrowDown');
  await select.press('Enter');
  await expect(card.locator('[data-role=agency-network-preview]')).toHaveAttribute('data-state','empty');
  await select.fill('Unlisted company');
  await expect(add).toBeDisabled();
  await select.fill('gamma');
  await card.getByRole('option',{name:'Gamma Transit'}).click();
  state.addStatus=503;
  await add.click();
  await expect(card.locator('[data-role=company-feedback]')).toContainText('Could not confirm');
  await expect(select).toHaveValue(third.agency_name);
  // A concurrent tab may have already added the company before the retry.
  state.items.push(third);
  state.addStatus=200;
  await add.click();
  await expect(card.locator('[data-role=company-feedback]')).toHaveText('Gamma Transit has been added.');
  await expect(rows).toHaveCount(3);
  await expect(select).toBeDisabled();
  await expect(page.locator('#workspace-selector option')).toHaveCount(3);
  await expect(page.locator('#workspace-selector')).toHaveValue(first.id);
  expect(state.preferred).toBe(first.id);
  expect(state.additions).toHaveLength(2);
  for (const req of state.additions) expect(req).toEqual({body:{agency_id:third.agency_id},auth:'Bearer workspace-token',header:undefined});
  await page.reload();
  await expect(rows).toHaveCount(3);
  await page.goBack();
  await expect(page).toHaveURL(/#settings$/);
  await expect(page.getByRole('table',{name:'List'})).toHaveCount(0);
  await page.locator('.user-menu-toggle').click();
  await entry.click();
  await expect(page).toHaveURL(/#companies$/);
  await expect(select).toBeDisabled();
  expect(state.unexpected).toEqual([]);
});

test('global supervisors keep account Settings without a personal selector or company directory',async({page,context})=>{
  const state=await setup(context);
  state.user={...user,role:'supervisor',company_id:null};
  await page.goto('./#settings');
  await expect(page.locator('#settings-name')).toBeEnabled();
  await page.locator('.user-menu-toggle').click();
  await expect(page.locator('[data-action=my-companies]')).toBeHidden();
  await expect(page.getByRole('link',{name:'Manage companies'})).toBeHidden();
  await expect(page.locator('.settings-workspaces')).toBeHidden();
  await expect(page.locator('#workspace-selector')).toBeHidden();
  expect(state.requests.some(r=>r.path.includes('/workspaces') || r.path.includes('agency-options'))).toBeFalsy();
  expect(state.unexpected).toEqual([]);
});

for (const {scenario, status, detail, message, focusPassword} of [
  {scenario: 'An incorrect Elettra password', status: 403, detail: {code: 'email_verification_reauthentication'}, focusPassword: true,
    message: 'The password you entered is incorrect. Enter the password you use to sign in to Elettra and try again. No verification email was sent.'},
  {scenario: 'An occupied email address', status: 409, detail: {code: 'email_verification_address_in_use'},
    message: 'This email address is already in use. Enter a different address.'},
  {scenario: 'A rate-limited email change', status: 429, detail: 'Too many requests',
    message: 'Too many attempts. Try again later.'},
]) {
  test(scenario + ' opens a dismissible dialog', async ({page,context}) => {
    const state = await setup(context);
    await page.route('**/auth/email-change/request', route => route.fulfill({
      status, json: {detail},
    }));
    await page.goto('./#settings');
    const email = page.getByLabel('New email address');
    const password = page.locator('#settings-email-password');
    await email.fill('taken@example.org');
    await password.fill('test-password');
    await page.getByRole('button', {name: 'Send verification link'}).click();
    const dialog = page.getByRole('dialog', {name: message, exact: true});
    await expect(dialog).toBeVisible();
    const bounds = await dialog.boundingBox();
    const viewport = page.viewportSize();
    expect(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2)).toBeLessThanOrEqual(1);
    await expect(dialog.getByRole('button', {name: 'Close'})).toBeFocused();
    await dialog.getByRole('button', {name: 'Close'}).click();
    await expect(dialog).toBeHidden();
    await expect(focusPassword ? password : email).toBeFocused();
    await expect(email).toHaveValue('taken@example.org');
    await expect(password).toHaveValue('');
    await expect(page.locator('[data-role="email-feedback"]')).toBeEmpty();
    await expect(page.locator('[data-role="current-email"]')).toHaveText(user.email);
    expect(state.unexpected).toEqual([]);
  });
}

test('closing an email notice preserves the next field chosen by the user', async ({page,context}) => {
  const state = await setup(context);
  await page.route('**/auth/email-change/request', route => route.fulfill({
    status: 409, json: {detail: {code: 'email_verification_address_in_use'}},
  }));
  await page.goto('./#settings');
  await page.locator('#settings-new-email').fill('taken@example.org');
  const password = page.locator('#settings-email-password');
  await password.fill('test-password');
  await page.locator('[data-form=email-change] [type=submit]').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // The close event arrives after the page is interactive again.
  const initialFocus = await dialog.evaluate(async element => {
    const closed = new Promise(resolve => element.addEventListener('close', resolve, {once: true}));
    element.querySelector('button').click();
    const restored = document.activeElement.id;
    document.querySelector('#settings-email-password').focus();
    await closed;
    return restored;
  });
  expect(initialFocus).toBe('settings-new-email');
  await expect(password).toBeFocused();
  expect(state.unexpected).toEqual([]);
});

test('Email change notices show the budget from each response', async ({page,context}) => {
  const state = await setup(context);
  await context.addInitScript(() => localStorage.setItem('elettra_lang','it'));
  const replies = [
    [403, {detail:{code:'email_verification_reauthentication'}}, 3, 'La password inserita non è corretta. Inserisci la password con cui accedi a Elettra e riprova. Nessuna email di verifica è stata inviata.'],
    [409, {detail:{code:'email_verification_address_in_use'}}, 2, 'Questo indirizzo email è già in uso.'],
    [202, {status:'accepted'}, 1, 'Riceverai il link di verifica a prova+$&@example.org.'],
    [202, {status:'accepted'}, 0, 'Riceverai il link di verifica a prova+$&@example.org.'],
    [429, {detail:'Too many requests'}, 0, 'Hai effettuato troppi tentativi. Riprova tra 2 minuti.', '61'],
    [429, {detail:'Too many requests'}, 0, 'Hai effettuato troppi tentativi. Riprova tra 1 minuto.', '15'],
    [429, {detail:'Too many requests'}, 0, 'Hai effettuato troppi tentativi. Riprova tra 1 minuto.', '60'],
  ];
  let index = 0;
  await page.route('**/auth/email-change/request', route => {
    const [status,json,remaining,,retryAfter] = replies[index++];
    const headers = {'X-Email-Change-Attempts-Remaining':String(remaining)};
    if (retryAfter) headers['Retry-After'] = retryAfter;
    return route.fulfill({status,json,headers});
  });
  await page.goto('./#settings');
  for (const [, , remaining, message] of replies) {
    await page.locator('#settings-new-email').fill('prova+$&@example.org');
    await page.locator('#settings-email-password').fill('test-password');
    await page.getByRole('button',{name:'Invia il link di verifica'}).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(message);
    await expect(dialog).toContainText('Tentativi rimasti: ' + remaining + '.');
    await dialog.getByRole('button',{name:'Chiudi'}).click();
  }
  expect(index).toBe(replies.length);
  expect(state.unexpected).toEqual([]);
});

test('language changes preserve an account draft and an outstanding email request', async ({page, context}) => {
  const state = await setup(context);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const requests = [];
  await page.route('**/auth/email-change/request', async route => {
    requests.push(route.request().method());
    await pending;
    await route.fulfill({status: 202, json: {status: 'accepted'}});
  });
  await page.goto('./#settings');
  const draft = page.locator('#settings-name');
  await draft.fill('Unsaved name');
  await page.getByLabel('New email address').fill('pending@example.test');
  await page.locator('#settings-email-password').fill('test-password');
  await page.getByRole('button', {name: 'Send verification link'}).click();
  try {
    await expect.poll(() => requests.length).toBe(1);
    for (const lang of ['de', 'fr', 'it']) {
      await page.locator('.language-select').selectOption(lang);
      await expect(draft).toHaveValue('Unsaved name');
      await expect(page.locator('#settings-email-password')).toHaveValue('test-password');
    }
  } finally { release(); }
  const status = page.locator('[data-role="email-feedback"]');
  await expect(status).toContainText('pending@example.test');
  await expect(status).toContainText('conferma');
  await expect(page.locator('#settings-email-password')).toHaveValue('');
  expect(requests).toEqual(['POST']);
  expect(state.unexpected).toEqual([]);
});
