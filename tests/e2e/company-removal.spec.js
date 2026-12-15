import { expect, test } from '@playwright/test';

const alpha = {id:'10000000-0000-4000-a000-000000000001',agency_id:'20000000-0000-4000-a000-000000000001',agency_name:'Alpha Transit'};
const beta = {id:'10000000-0000-4000-a000-000000000002',agency_id:'20000000-0000-4000-a000-000000000002',agency_name:'Beta Transit'};
const gamma = {id:'10000000-0000-4000-a000-000000000003',agency_id:'20000000-0000-4000-a000-000000000003',agency_name:'Gamma Transit'};

const states = new WeakMap();
test.afterEach(async ({context}) => {expect(states.get(context)?.errors ?? []).toEqual([])});

async function setup(context, lang='en') {
  const state = {
    user:{id:'account-one',email:'user@example.test',full_name:'Test User',role:'viewer',company_id:alpha.agency_id},
    items:[alpha,beta],preferred:alpha.id,reasons:new Map(),deletes:[],unexpected:[],
    errors:[],eligibilityStatus:200,deleteStatus:200,deleteReasons:[],authReads:0,listReads:0,
  };
  states.set(context,state);
  context.on('weberror',error=>state.errors.push(error.error().message));
  await context.addInitScript(lang=>{
    if (!/^https?:$/.test(location.protocol)) return;
    if(!localStorage.getItem('removal-seeded')) {
      localStorage.setItem('access_token','workspace-token');
      localStorage.setItem('elettra_lang',lang);
      localStorage.setItem('elettra.usageNotice.dismissed.v1','true');
      localStorage.setItem('removal-seeded','true');
    }
  },lang);
  await context.route('**/runtime-config.json',r=>r.fulfill({json:{PERSONAL_WORKSPACES_ENABLED:true}}));
  await context.route('**/auth/me',r=>{state.authReads++;return r.fulfill({json:state.user})});
  const directory = () => ({workspaces:state.items,default_workspace_id:state.preferred});
  const remove = id => {
    state.items=state.items.filter(item=>item.id!==id);
    const next=state.items.find(item=>item.id===state.preferred)??state.items[0];
    if(!state.items.some(item=>item.agency_id===state.user.company_id)) state.user.company_id=next.agency_id;
    state.preferred=next.id;
    return {...directory(),replacement_workspace_id:next.id,account_company_id:state.user.company_id};
  };
  await context.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==='/api/v1/version') return route.fulfill({json:{version:'test'}});
    if(path==='/api/v1/workspaces/removal') {
      return route.fulfill({status:state.eligibilityStatus,json:{workspaces:state.items.map(item=>{
        const reasons=state.items.length===1?['last_workspace']:state.reasons.get(item.id)??[];
        return {workspace_id:item.id,removable:state.malformedEligibility||!reasons.length,reasons};
      })}});
    }
    if(path==='/api/v1/workspaces' && req.method()==='GET') {
      state.listReads++;
      const body=directory();
      if(state.directoryGate && state.listReads>1) await state.directoryGate;
      return route.fulfill({json:body});
    }
    if(path==='/api/v1/workspaces' && req.method()==='POST') {
      const company=[alpha,beta,gamma].find(item=>item.agency_id===req.postDataJSON().agency_id);
      const row={...company,id:'10000000-0000-4000-a000-000000000009'};
      state.items.push(row);
      return route.fulfill({json:row});
    }
    if(path.startsWith('/api/v1/workspaces/') && req.method()==='DELETE') {
      const id=path.split('/').at(-1);
      state.deletes.push({id,headers:req.headers(),body:req.postData()});
      if(state.deleteGate) await state.deleteGate;
      if(state.deleteStatus===409) {
        state.reasons.set(id,state.deleteReasons);
        return route.fulfill({status:409,json:{detail:{code:'workspace_removal_blocked',reasons:state.deleteReasons}}});
      }
      if(state.deleteStatus===503) return route.fulfill({status:503,json:{detail:{code:'workspace_removal_unavailable'}}});
      const result=remove(id);
      if(state.abortAfterCommit) return route.abort('failed');
      return route.fulfill({json:result});
    }
    if(path==='/api/v1/agency/agency-options') return route.fulfill({json:{schema_version:1,
      items:[alpha,beta,gamma].map((item,i)=>({id:item.agency_id,agency_name:item.agency_name,gtfs_agency_id:String(i)}))}});
    if(path.endsWith('/network-preview')) return route.fulfill({json:{agency_name:'Gamma Transit',lines:[]}});
    state.unexpected.push(req.method()+' '+path);
    return route.fulfill({status:500,json:{detail:'Missing test mock'}});
  });
  return state;
}

const rowFor = (page,company) => page.getByRole('table').locator('tbody tr').filter({hasText:company.agency_name});
const removeButton = (page,company) => rowFor(page,company).locator('[data-remove-workspace]');
const feedback = page=>page.locator('[data-role=company-removal-feedback]');

test('cancel preserves the company and confirmed removal refreshes the list, selector and add choices',async({page,context})=>{
  const state=await setup(context);
  await page.goto('./#companies');
  const button=removeButton(page,beta);
  await expect(button).toBeEnabled();
  await expect(page.getByRole('button',{name:'Check again'})).toHaveCount(0);
  page.once('dialog',async dialog=>{expect(dialog.message()).toBe('Remove Beta Transit from your account?');await dialog.dismiss()});
  await button.click();
  expect(state.deletes).toHaveLength(0);
  await expect(rowFor(page,beta)).toBeVisible();
  const input=page.locator('#settings-add-company');
  await input.fill('Gamma');
  await page.getByRole('option',{name:'Gamma Transit'}).click();
  page.once('dialog',dialog=>dialog.accept());
  await button.click();
  await expect(rowFor(page,beta)).toHaveCount(0);
  await expect(feedback(page)).toBeHidden();
  await expect(page.locator('#workspace-selector')).toHaveValue(alpha.id);
  await expect(page.locator('#workspace-selector option')).toHaveCount(1);
  await expect(input).toHaveValue('Gamma Transit');
  await expect(removeButton(page,alpha)).toBeDisabled();
  await input.fill('Beta');
  await page.getByRole('option',{name:'Beta Transit'}).click();
  await page.getByRole('button',{name:'Add company',exact:true}).click();
  await expect(rowFor(page,beta)).toBeVisible();
  await expect(page.locator('#workspace-selector option')).toHaveCount(2);
  expect(state.items.find(item=>item.agency_id===beta.agency_id).id).not.toBe(beta.id);
  expect(state.deletes).toHaveLength(1);
  expect(state.deletes[0].headers.authorization).toBe('Bearer workspace-token');
  expect(state.deletes[0].headers['x-workspace-id']).toBeUndefined();
  expect(state.deletes[0].body).toBeNull();
  expect(state.unexpected).toEqual([]);
});

test('blocked removals explain saved data and pending work; the last company stays disabled',async({page,context})=>{
  const state=await setup(context);
  state.reasons.set(beta.id,['has_resources','pending_work']);
  await page.goto('./#companies');
  await expect(removeButton(page,beta)).toBeDisabled();
  await expect(removeButton(page,beta)).toHaveAccessibleDescription(/delete all saved data.*Processing or cleanup is still pending\./);
  await expect(rowFor(page,beta).getByText('Processing or cleanup is still pending.')).toBeVisible();
  state.items=[alpha];
  await page.reload();
  await expect(removeButton(page,alpha)).toBeDisabled();
  await expect(rowFor(page,alpha).locator('.settings-company-removal-reason')).toHaveCount(0);
  expect(state.deletes).toHaveLength(0);
  expect(state.unexpected).toEqual([]);
});

test('saved data has an accessible info button next to Remove', async ({ page, context, isMobile }) => {
  const state = await setup(context, 'it');
  state.reasons.set(beta.id, ['has_resources']);
  await page.goto('./#companies');
  const row = rowFor(page, beta);
  const info = row.getByRole('button', { name: 'Perché non posso rimuovere Beta Transit?' });
  const tip = row.getByRole('tooltip', { includeHidden: true });
  await expect(info).toBeVisible();
  await expect(removeButton(page, beta)).toBeDisabled();
  await expect(info).toHaveAccessibleDescription(/devi prima eliminare tutti i dati salvati nel suo spazio di lavoro/);
  await expect(tip).toBeHidden();
  await expect(row.locator('.settings-company-removal-reason')).toHaveCount(0);
  await expect(rowFor(page, alpha).getByRole('tooltip', { includeHidden: true })).toHaveCount(0);

  if (isMobile) {
    await info.tap();
  } else {
    await info.hover();
    await expect(tip).toBeVisible();
    await page.getByRole('heading', { level: 1 }).hover();
    await expect(tip).toBeHidden();
    await removeButton(page, alpha).focus();
    await page.keyboard.press('Tab');
    await expect(info).toBeFocused();
  }
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('fermate personalizzate, turni macchina');
  await expect(info).toHaveAttribute('aria-expanded', 'true');
  const box = await tip.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width);
  if (isMobile) await page.getByRole('heading', { level: 1 }).tap();
  else await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(info).toHaveAttribute('aria-expanded', 'false');
  expect(state.deletes).toHaveLength(0);
  expect(state.unexpected).toEqual([]);
});

test('a conflict refreshes eligibility and preserves an add-company selection',async({page,context})=>{
  const state=await setup(context);
  await page.goto('./#companies');
  await expect(removeButton(page,beta)).toBeEnabled();
  const input=page.locator('#settings-add-company');
  await input.fill('Gamma');
  await page.getByRole('option',{name:'Gamma Transit'}).click();
  state.deleteStatus=409;state.deleteReasons=['has_resources'];
  page.once('dialog',dialog=>dialog.accept());
  await removeButton(page,beta).click();
  await expect(feedback(page)).toContainText('first delete all saved data from its workspace');
  await expect(removeButton(page,beta)).toBeDisabled();
  await expect(input).toHaveValue('Gamma Transit');
  await expect(page.getByRole('button',{name:'Add company',exact:true})).toBeEnabled();
  await expect(page.locator('#workspace-selector')).toHaveValue(alpha.id);
  expect(state.items).toHaveLength(2);
  expect(state.unexpected).toEqual([]);
});

test('eligibility failures and malformed flags keep removal disabled and can retry',async({page,context})=>{
  const state=await setup(context);
  state.eligibilityStatus=503;
  await page.goto('./#companies');
  await expect(rowFor(page,beta)).toContainText('Removal is temporarily unavailable.');
  await expect(removeButton(page,beta)).toBeDisabled();
  state.eligibilityStatus=200;state.reasons.set(beta.id,['has_resources']);state.malformedEligibility=true;
  await page.getByRole('button',{name:'Check again'}).click();
  await expect(removeButton(page,beta)).toBeDisabled();
  await expect(page.getByRole('button',{name:'Check again'})).toBeEnabled();
  state.malformedEligibility=false;state.reasons.clear();
  await page.getByRole('button',{name:'Check again'}).click();
  await expect(removeButton(page,beta)).toBeEnabled();
  await expect(page.getByRole('button',{name:'Check again'})).toHaveCount(0);
  expect(state.unexpected).toEqual([]);
});

test('an outstanding removal locks both mutations and cannot submit twice',async({page,context})=>{
  const state=await setup(context);
  let release;
  state.deleteGate=new Promise(resolve=>{release=resolve});
  await page.goto('./#companies');
  const button=removeButton(page,beta);
  await expect(button).toBeEnabled();
  page.once('dialog',dialog=>dialog.accept());
  await button.click();
  await expect.poll(()=>state.deletes.length).toBe(1);
  await page.locator('.language-select').selectOption('it');
  await expect(feedback(page)).toHaveText('Rimozione di Beta Transit…');
  await expect(button).toBeDisabled();
  await expect(page.locator('#settings-add-company')).toBeDisabled();
  await button.dispatchEvent('click');
  expect(state.deletes).toHaveLength(1);
  release();
  await expect(rowFor(page,beta)).toHaveCount(0);
  expect(state.unexpected).toEqual([]);
});

test('removing the first active company reloads verified identity and selects its replacement',async({page,context})=>{
  const state=await setup(context);
  await page.goto('./#companies');
  await expect(removeButton(page,alpha)).toBeEnabled();
  page.once('dialog',dialog=>dialog.accept());
  await Promise.all([page.waitForEvent('load'),removeButton(page,alpha).click()]);
  await expect(rowFor(page,alpha)).toHaveCount(0);
  await expect(page.locator('#workspace-selector')).toHaveValue(beta.id);
  await expect(removeButton(page,beta)).toBeDisabled();
  expect(state.authReads).toBeGreaterThan(1);
  expect(state.user.company_id).toBe(beta.agency_id);
  expect(state.unexpected).toEqual([]);
});

test('a lost success response reconciles the directory before another attempt',async({page,context})=>{
  const state=await setup(context);
  state.abortAfterCommit=true;
  await page.goto('./#companies');
  await expect(removeButton(page,beta)).toBeEnabled();
  page.once('dialog',dialog=>dialog.accept());
  await removeButton(page,beta).click();
  await expect(rowFor(page,beta)).toHaveCount(0);
  await expect(feedback(page)).toBeHidden();
  await expect(removeButton(page,alpha)).toBeDisabled();
  expect(state.deletes).toHaveLength(1);
  expect(state.unexpected).toEqual([]);
});

test('a late directory response cannot restore a removed company',async({page,context})=>{
  const state=await setup(context);
  let release;
  state.directoryGate=new Promise(resolve=>{release=resolve});
  await page.goto('./#companies');
  await expect(removeButton(page,beta)).toBeEnabled();
  await expect.poll(()=>state.listReads).toBeGreaterThan(1);
  const reads = state.listReads;
  await page.locator('.language-select').selectOption('it');
  await expect(page.getByRole('heading', {name: 'Aziende di trasporto'})).toBeVisible();
  expect(state.listReads).toBe(reads);
  page.once('dialog',dialog=>dialog.accept());
  await removeButton(page,beta).click();
  await expect(rowFor(page,beta)).toHaveCount(0);
  release();
  await expect(page.locator('#settings-add-company')).toBeEnabled();
  await expect(rowFor(page,beta)).toHaveCount(0);
  await expect(page.locator('#workspace-selector option')).toHaveCount(1);
  expect(state.unexpected).toEqual([]);
});

for(const [lang,title,remove,last] of [
  ['en','Transport companies','Remove','At least one company must remain.'],
  ['it','Aziende di trasporto','Rimuovi','Deve rimanere almeno un’azienda.'],
  ['fr','Entreprises de transport','Retirer','Au moins une entreprise doit rester associée.'],
  ['de','Verkehrsunternehmen','Entfernen','Mindestens ein Unternehmen muss bestehen bleiben.'],
]) {
  test('removal labels and reasons fit in '+lang,async({page,context},testInfo)=>{
    const state=await setup(context,lang);
    state.items=[{...alpha,agency_name:'Autolinee Regionali Luganesi'}];
    await page.goto('./#companies');
    await expect(page.getByRole('heading',{level:1,name:title,exact:true})).toBeVisible();
    const button=page.locator('[data-remove-workspace]');
    await expect(button).toHaveText(remove);
    await expect(button).toBeDisabled();
    await expect(page.getByRole('table')).not.toContainText(last);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const [table,input] = await Promise.all([page.getByRole('table').boundingBox(),page.locator('#settings-add-company').boundingBox()]);
    expect(Math.abs(table.x+table.width-input.x-input.width)).toBeLessThan(2);
    await page.screenshot({path:testInfo.outputPath('removal-'+lang+'.png')});
    expect(state.unexpected).toEqual([]);
  });
}

test('removal in another tab blocks a stale editor until explicit recovery and ignores late responses', async ({page,context}) => {
  const state=await setup(context);
  await context.addInitScript(()=>Object.defineProperty(crypto,'randomUUID',{configurable:true,value:undefined}));
  await page.goto('./#settings');
  await expect(page.locator('#settings-name')).toBeVisible();
  await page.locator('#settings-name').fill('Draft for Alpha');
  await page.evaluate(async () => {
    const store=await import('/elettra/src/store.js');
    store.setOwnedBuses([{id:'old-bus',name:'Old Alpha cache'}]);
    sessionStorage.setItem('elettra.workspace.cache.account-one.10000000-0000-4000-a000-000000000001.draft','old');
  });
  let release;
  await page.route('**/api/v1/user/buses/',async route=>{
    await new Promise(resolve=>{release=resolve});
    await route.fulfill({json:[{name:'Late Alpha bus'}]}).catch(()=>{});
  });
  await page.evaluate(() => {
    window.lateResult='pending';
    void fetch('/api/v1/user/buses/',{headers:{Authorization:'Bearer workspace-token'}})
      .then(r=>r.json()).then(()=>window.lateResult='accepted').catch(e=>window.lateResult=e.name);
  });
  await expect.poll(()=>Boolean(release)).toBe(true);
  const other=await context.newPage();
  await other.goto('./#companies');
  await expect(removeButton(other,alpha)).toBeEnabled();
  other.once('dialog',dialog=>dialog.accept());
  await removeButton(other,alpha).click();
  const recovery=page.locator('.workspace-recovery');
  await expect(recovery).toContainText('Alpha Transit is no longer associated');
  await expect(page.locator('.layout-article')).toHaveAttribute('inert','');
  await expect(page.locator('#settings-name')).toHaveValue('Draft for Alpha');
  await expect(page.locator('#workspace-selector')).toBeDisabled();
  release();
  await expect.poll(()=>page.evaluate(()=>window.lateResult)).toBe('AbortError');
  expect(await page.evaluate(()=>sessionStorage.getItem('elettra.workspace.cache.account-one.10000000-0000-4000-a000-000000000001.draft'))).toBeNull();
  await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'Continue with Beta Transit'}).click()]);
  await expect(page.locator('#workspace-selector')).toHaveValue(beta.id);
  await expect(page.locator('#settings-name')).toHaveValue(state.user.full_name);
  expect(await page.evaluate(async () => (await import('/elettra/src/store.js')).getOwnedBuses())).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('focus discovers remote removal; reopening a stale selection uses a verified surviving company', async ({page,context}) => {
  const state=await setup(context);
  await page.goto('./#settings');
  await expect(page.locator('#workspace-selector')).toHaveValue(alpha.id);
  state.items=[beta];state.preferred=beta.id;state.user.company_id=beta.agency_id;
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.workspace-recovery')).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('access_token'))).toBe('workspace-token');
  await page.reload();
  await expect(page.locator('#workspace-selector')).toHaveValue(beta.id);
  await expect(page.locator('.workspace-recovery')).toBeHidden();
  expect(state.unexpected).toEqual([]);
});

test('surviving tab refreshes the directory and account reference without losing its draft', async ({page,context}) => {
  const state=await setup(context);
  await page.goto('./#settings');
  await expect(page.locator('#workspace-selector')).toHaveValue(alpha.id);
  state.user.company_id=beta.agency_id;
  await page.locator('#settings-name').fill('Keep my draft');
  state.items=[alpha];state.preferred=alpha.id;state.user.company_id=alpha.agency_id;
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#workspace-selector option')).toHaveCount(1);
  await expect(page.locator('#settings-name')).toHaveValue('Keep my draft');
  await expect(page.locator('.workspace-recovery')).toBeHidden();
  expect(state.unexpected).toEqual([]);
});

test('a scoped missing-workspace response triggers recovery without accepting its body', async ({page,context}) => {
  const state=await setup(context);
  await page.goto('./#settings');
  await expect(page.locator('#workspace-selector')).toHaveValue(alpha.id);
  state.items=[beta];state.preferred=beta.id;state.user.company_id=beta.agency_id;
  await page.route('**/api/v1/user/buses/',r=>r.fulfill({status:404,json:{detail:'Workspace not found'}}));
  expect(await page.evaluate(async()=>{
    try { await fetch('/api/v1/user/buses/',{headers:{Authorization:'Bearer workspace-token'}});return 'accepted'; }
    catch(e){return e.name;}
  })).toBe('AbortError');
  await expect(page.locator('.workspace-recovery')).toBeVisible();
  expect(state.unexpected).toEqual([]);
});

test('changing language keeps the selected company and does not reload its data', async ({ page, context }) => {
  const state = await setup(context);
  await page.goto('./#companies');
  const input = page.locator('#settings-add-company');
  await input.fill('Gamma');
  await page.getByRole('option', {name: 'Gamma Transit'}).click();
  await expect(removeButton(page, beta)).toBeEnabled();
  const reads = state.listReads;
  // If a language switch reopens the directory, the page would now show Retry.
  await page.route('**/api/v1/workspaces', route => {
    if (route.request().method() === 'GET') {
      state.listReads++;
      return route.fulfill({status: 503, json: {}});
    }
    return route.fallback();
  });
  for (const [lang, title] of [['it','Aziende di trasporto'], ['de','Verkehrsunternehmen'], ['fr','Entreprises de transport'], ['en','Transport companies']]) {
    await page.locator('.language-select').selectOption(lang);
    await expect(page.getByRole('heading', {level: 1, name: title})).toBeVisible();
    await expect(input).toHaveValue('Gamma Transit');
    await expect(page.locator('[data-form="add-workspace"] [type=submit]')).toBeEnabled();
    await expect(page.locator('[data-role="agency-directory-retry"]')).toBeHidden();
    await expect(page.locator('.page-load-error')).toHaveCount(0);
    expect(state.listReads).toBe(reads);
  }
  expect(state.unexpected).toEqual([]);
});
