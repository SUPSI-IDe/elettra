import test from 'node:test';
import assert from 'node:assert/strict';
import { bindWorkspace, clearWorkspace, currentWorkspace, isWorkspaceRequest, rememberTabWorkspace,
  validateWorkspaceList, workspaceCacheKey, forgetWorkspaceCache, publishWorkspaceRemoval } from '../src/workspace-context.js';

const a = '10000000-0000-4000-a000-000000000001', b = '20000000-0000-4000-a000-000000000002';
const items = [{id:a,agency_id:b,agency_name:'Alpha'}, {id:b,agency_id:a,agency_name:'Beta'}];
const payload = { workspaces:items, default_workspace_id:a };

test('workspace lists require unique legitimate companies, identifiers and an owned default', () => {
  assert.equal(validateWorkspaceList(payload).defaultId,a);
  for (const malformed of [null, {}, {...payload,default_workspace_id:'wrong'}, {...payload,workspaces:[items[0],items[0]]},
    {...payload,workspaces:[{...items[0],agency_name:''}]}, {...payload,workspaces:[items[0],{...items[1], agency_id:b}]}]) {
    assert.throws(() => validateWorkspaceList(malformed));
  }
});

test('a tab restores only its verified account selection and keeps account caches separate', t => {
  const storage = new Map();
  const original = globalThis.sessionStorage;
  globalThis.sessionStorage = { getItem:k=>storage.get(k), setItem:(k,v)=>storage.set(k,v), removeItem:k=>storage.delete(k),
    get length(){ return storage.size; }, key:i=>[...storage.keys()][i] };
  t.after(()=>{ clearWorkspace({forget:true}); globalThis.sessionStorage=original; });
  const user = {id:'owner',company_id:a};
  assert.equal(bindWorkspace(user,'token',payload).active.id,a);
  assert.equal(workspaceCacheKey('fleet'), 'elettra.workspace.cache.owner.'+a+'.fleet');
  rememberTabWorkspace('owner',b);
  assert.equal(currentWorkspace().active.id,a);
  clearWorkspace();
  assert.equal(bindWorkspace(user,'token',payload).active.id,b);
  clearWorkspace();
  assert.equal(bindWorkspace({...user,id:'another'},'other-token',payload).active.id,a);
  clearWorkspace();
  rememberTabWorkspace('owner','foreign');
  assert.equal(bindWorkspace(user,'token',payload).active.id,a);
});

test('attach a workspace only to business paths at the configured API origin and base path', () => {
  const origin='https://example.test', root='https://api.example.test/server';
  for(const suffix of ['user/buses/', 'gtfs/gtfs-stops/', 'simulation/prediction-runs/', 'yearly-analysis/',
    'economic/defaults', 'environmental/vehicles', 'agency/agencies/abc']) {
    assert.ok(isWorkspaceRequest(new Request(root+'/api/v1/'+suffix),root,origin));
  }
  for(const path of ['/auth/me','/api/v1/agency/agency-options','/api/v1/workspaces','/api/v1/version','/api/v1/supervision/runs']) {
    assert.equal(isWorkspaceRequest(root+path,root,origin),false);
  }
  assert.equal(isWorkspaceRequest('https://external.test/server/api/v1/user/buses/',root,origin),false);
  assert.equal(isWorkspaceRequest('/api/v1/user/buses/','',origin),true);
});

test('an already-dispatched request keeps its original workspace and ignores a late response', async t => {
  const {installAuthRedirectHandler} = await import('../src/api/client.js');
  const prior = {sessionStorage:globalThis.sessionStorage, localStorage:globalThis.localStorage, location:globalThis.location};
  Object.assign(globalThis, {
    sessionStorage: { getItem:()=>null, setItem:()=>{}, removeItem:()=>{}, length:0 },
    localStorage: { getItem:()=> 'token' }, location:{href:'https://example.test/elettra/'},
  });
  t.after(()=>{ clearWorkspace({forget:true}); Object.assign(globalThis,prior); });
  bindWorkspace({id:'owner',company_id:b},'token',payload);
  let finish, captured;
  t.mock.method(globalThis,'fetch',(_url, options)=>{
    captured=options;
    return new Promise(resolve=>{ finish=resolve; });
  });
  installAuthRedirectHandler(()=>assert.fail('Stale 401 ended the session'));
  const pending=fetch('/api/v1/user/buses/',{headers:{Authorization:'Bearer token'}});
  assert.equal(captured.headers.get('X-Workspace-ID'),a);
  clearWorkspace();
  assert.equal(captured.signal.aborted,true);
  finish(new Response(null,{status:401}));
  await assert.rejects(pending,{name:'AbortError'});
});


test('removing scoped caches snapshots keys before storage can reorder them', t => {
  const prefix='elettra.workspace.cache.owner.'+a+'.';
  const storage=new Map([[prefix+'fleet','old'],[prefix+'draft','old'],[prefix+'models','old'],['other','keep']]);
  const original=globalThis.sessionStorage;
  globalThis.sessionStorage={
    get length(){return storage.size;},
    key:i=>[...storage.keys()].sort((a,b)=>storage.size%2?a.localeCompare(b):b.localeCompare(a))[i],
    removeItem:k=>storage.delete(k),
  };
  t.after(()=>{globalThis.sessionStorage=original;});
  forgetWorkspaceCache('owner',a);
  assert.deepEqual([...storage],[['other','keep']]);
});


test('removal invalidations work on HTTP staging without secure-context crypto', t => {
  const prior={sessionStorage:globalThis.sessionStorage,localStorage:globalThis.localStorage,document:globalThis.document};
  const cryptoDescriptor=Object.getOwnPropertyDescriptor(globalThis,'crypto');
  Object.defineProperty(globalThis,'crypto',{configurable:true,value:{}});
  let published, event;
  Object.assign(globalThis,{
    sessionStorage:{length:0,key:()=>null},
    localStorage:{setItem:(key,value)=>{published={key,value:JSON.parse(value)};}},
    document:{dispatchEvent:value=>{event=value;}},
  });
  t.after(()=>{Object.assign(globalThis,prior);Object.defineProperty(globalThis,'crypto',cryptoDescriptor);});
  publishWorkspaceRemoval('owner',a);
  assert.equal(published.key,'elettra.workspace.removed');
  assert.equal(published.value.owner,'owner');
  assert.equal(published.value.id,a);
  assert.equal(typeof published.value.nonce,'number');
  assert.equal(event.type,'workspace:check');
  assert.deepEqual(event.detail,{localMutation:true});
});
