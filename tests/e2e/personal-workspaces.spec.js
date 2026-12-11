import { expect, test } from '@playwright/test';

const first = { id:'10000000-0000-4000-a000-000000000001', agency_id:'20000000-0000-4000-a000-000000000001',agency_name:'Alpha Transit' };
const second = { id:'10000000-0000-4000-a000-000000000002',agency_id:'20000000-0000-4000-a000-000000000002',agency_name:'Beta Transit' };
const user = {id:'account-one',email:'user@example.test',full_name:'Test Analyst',company_id:first.agency_id,role:'analyst'};

async function setup(context) {
  const state = { items:[first,second], preferred:first.id, status:200, preferenceStatus:204, requests:[], unexpected:[] };
  await context.addInitScript(() => {
    if (location.protocol === 'http:' && !localStorage.getItem('seeded')) {
      localStorage.setItem('access_token','workspace-token');
      localStorage.setItem('seeded','1');
      localStorage.setItem('elettra.usageNotice.dismissed.v1','true');
    }
  });
  await context.route('**/runtime-config.json', route => route.fulfill({json:{PERSONAL_WORKSPACES_ENABLED:true}}));
  await context.route('**/auth/me', route => route.fulfill({json:user}));
  await context.route('**/api/v1/**', route => {
    const request=route.request(), path=new URL(request.url()).pathname;
    const header=request.headers()['x-workspace-id'];
    state.requests.push({path, header});
    if(path==='/api/v1/version') return route.fulfill({json:{version:'test'}});
    if(path==='/api/v1/workspaces' && request.method()==='GET') return route.fulfill({status:state.status,
      json:{workspaces:state.items,default_workspace_id:state.preferred}});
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
  await selector.selectOption(second.id);
  await expect(page.locator('#settings-name')).toHaveValue(user.full_name);
  await expect(selector).toHaveValue(second.id);
  expect(state.unexpected).toEqual([]);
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
