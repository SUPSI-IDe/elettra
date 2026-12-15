import { test, expect } from '@playwright/test';
import { loadManifest, assertOwnedStack, sql } from '../../test-support/live-integration.js';
import { mockTurnstile } from '../../test-support/turnstile-fixture.js';

const data=loadManifest(), base=data.base_url, password='Recovered-Secure_9Nz5!';
const bearer=token=>({Authorization:`Bearer ${token}`});
async function login(request,user,pwd=user.password) {
  const r=await request.post(`${base}/auth/login`,{data:{email:user.email,password:pwd}});
  expect(r.status()).toBe(200);return (await r.json()).access_token;
}
function businessFingerprint() {
  const tables=sql(data,"SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('users','auth_sessions','audit_events','auth_attempt_counters','password_recovery_jobs','password_reset_tokens') ORDER BY tablename").split('\n');
  if (!tables.every(name=>/^[a-z_]+$/.test(name))) throw new Error('Unexpected isolated table name');
  return sql(data,`SELECT md5(coalesce(string_agg(value,'|' ORDER BY value),'')) FROM (${tables.map(table=>`SELECT '${table}:'||row_to_json(t)::text AS value FROM ${table} t`).join(' UNION ALL ')}) snapshot`);
}
async function messageFor(email,subject) {
  let found;
  await expect.poll(async()=>{
    const list=await (await fetch(`${data.mailpit_url}/api/v1/messages`)).json();
    found=list.messages.find(row=>row.To.some(to=>to.Address===email)&&row.Subject===subject);
    return Boolean(found);
  },{timeout:15000}).toBe(true);
  return (await fetch(`${data.mailpit_url}/api/v1/message/${found.ID}`)).json();
}

test.beforeAll(async()=>{if(!data.recovery) throw new Error('Start the recovery fixture');await assertOwnedStack(data);});

for(const role of ['analyst','supervisor']) test(`real email recovery for ${role} preserves data, revokes sessions and permits a new login`,async({page,context,request},info)=>{
  const surface=info.project.name==='live-mobile'?'mobile':'desktop';
  const user=data.users[`recovery_${role}_${surface}`], other=data.users.other;
  const identity=sql(data,`SELECT row_to_json(t)::text FROM (SELECT id,email,full_name,role,company_id FROM users WHERE id='${user.id}') t`);
  const first=await login(request,user),second=await login(request,user),unrelated=await login(request,other);
  const original=businessFingerprint();
  const errors=[],failed=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('requestfailed',r=>{if(r.url().startsWith(base)&&r.failure()?.errorText!=='net::ERR_ABORTED') failed.push(r.failure()?.errorText);});
  await context.addInitScript(()=>{localStorage.setItem('elettra_lang','it');localStorage.setItem('elettra.usageNotice.dismissed.v1','true');});
  await mockTurnstile(page,{autoPass:true});
  await page.goto('./#login');await page.locator('[data-partial="forgot-password"]').click();
  await page.locator('#recovery-email').fill(user.email);
  await expect(page.locator('[data-form="forgot-password"] [type="submit"]')).toBeEnabled();
  await page.locator('[data-form="forgot-password"] [type="submit"]').click();
  await expect(page.locator('[data-role="recovery-feedback"]')).toContainText(`Se ${user.email} è un indirizzo registrato`);
  const mail=await messageFor(user.email,'Reimposta la password Elettra');
  const link=mail.Text.match(/http:\/\/[^\s]+#reset-password\?token=[A-Za-z0-9_-]{43}/)?.[0];
  expect(Boolean(link)).toBe(true);
  const url=new URL(link);expect(url.origin).toBe(base);expect(url.pathname).toBe('/elettra/');
  const proof=new URLSearchParams(url.hash.split('?')[1]).get('token');
  // Another browser account is intentionally retained during the public reset.
  await page.evaluate(token=>localStorage.setItem('access_token',token),unrelated);
  await page.goto(link);await expect(page).toHaveURL(`${base}/elettra/#reset-password`);
  await page.locator('#reset-password').fill(password);await page.locator('#reset-confirmation').fill(password);
  await page.locator('[data-form="reset-password"] [type="submit"]').click();
  await expect(page.locator('[data-role="reset-feedback"]')).toContainText('La password è stata modificata');
  expect(await page.evaluate(()=>localStorage.getItem('access_token'))).toBe(unrelated);
  expect((await request.get(`${base}/auth/me`,{headers:bearer(first)})).status()).toBe(401);
  expect((await request.get(`${base}/auth/me`,{headers:bearer(second)})).status()).toBe(401);
  expect((await request.get(`${base}/auth/me`,{headers:bearer(unrelated)})).status()).toBe(200);
  expect((await request.post(`${base}/auth/password-reset/confirm`,{data:{token:proof,new_password:password,confirm_password:password}})).status()).toBe(400);
  const notice=await messageFor(user.email,'Password Elettra aggiornata');
  expect(notice.Text).not.toContain(proof);expect(notice.HTML).not.toContain('#reset-password');
  expect((await request.post(`${base}/auth/login`,{data:{email:user.email,password:user.password}})).status()).toBe(401);
  const credential=await login(request,user,password);
  const current=await request.get(`${base}/auth/me`,{headers:bearer(credential)});
  expect(current.status()).toBe(200);expect((await current.json()).role).toBe(role);
  expect(sql(data,`SELECT row_to_json(t)::text FROM (SELECT id,email,full_name,role,company_id FROM users WHERE id='${user.id}') t`)).toBe(identity);
  expect(businessFingerprint()).toBe(original);
  expect(sql(data,`SELECT count(*) FROM audit_events WHERE action='account.password_changed' AND owner_user_id='${user.id}' AND actor_kind='anonymous' AND metadata->>'method'='password_recovery'`)).toBe('1');
  await expect.poll(()=>sql(data,`SELECT count(*) FROM password_recovery_jobs WHERE user_id='${user.id}' AND payload_ciphertext IS NOT NULL`)).toBe('0');
  const persisted=await page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage},history:history.state,name:window.name}));
  expect(persisted).not.toContain(proof);expect(persisted).not.toContain(password);
  expect(errors).toEqual([]);expect(failed).toEqual([]);
  if(role==='supervisor') expect((await current.json()).company_id).toBeNull();
});

test('unknown addresses produce the same receipt and no message or account mutation',async({page},info)=>{
  const email=`unknown-${info.project.name}@integration.example.com`;
  await page.addInitScript(()=>localStorage.setItem('elettra_lang','it'));
  await mockTurnstile(page, {autoPass:true});
  await page.goto('./#forgot-password');
  await page.locator('#recovery-email').fill(email);
  const [receipt] = await Promise.all([
    page.waitForResponse(r => r.url() === base + '/auth/password-reset/request'),
    page.locator('[data-form="forgot-password"] [type="submit"]').click(),
  ]);
  expect(receipt.status()).toBe(202);
  expect((await receipt.json()).status).toBe('accepted');
  await expect(page.locator('[data-role="recovery-feedback"]')).toHaveText(
    `Se ${email} è un indirizzo registrato, riceverai un’email con le istruzioni. Controlla anche la posta indesiderata.`
  );
  await expect.poll(()=>sql(data,"SELECT count(*) FROM password_recovery_jobs WHERE user_id IS NULL AND completed_at IS NULL"),{timeout:10000}).toBe('0');
  const messages=await (await fetch(`${data.mailpit_url}/api/v1/messages`)).json();
  expect(messages.messages.some(row=>row.To.some(to=>to.Address===email))).toBe(false);
  expect(sql(data,`SELECT count(*) FROM users WHERE email='${email}'`)).toBe('0');
});
