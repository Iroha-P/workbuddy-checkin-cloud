import {test} from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/oauth-check.mjs';
const host = 'https://example.invalid';
const env = { WB_CLIENT_ID: 'demo', WB_CLIENT_SECRET: 'fake-only', WB_REDIRECT_URI: host+'/callback' };
const call = (path,cookie='') => app.fetch(new Request(host+path,{headers:{cookie}}),env);
async function begin() {
  const r = await call('/login');
  const url = new URL(r.headers.get('location'));
  assert.equal(url.origin,'https://www.workbuddy.cn');
  assert.equal(url.pathname,'/openapi/v2/authorize');
  assert.equal(url.searchParams.get('scope'),'user.profile.readable');
  assert.ok(!url.href.includes('fake-only'));
  const header = r.headers.get('set-cookie');
  assert.match(header,/Secure; HttpOnly; SameSite=Lax/);
  return {cookie:header.split(';')[0], path:'/callback?code=fake-code&state='+url.searchParams.get('state')};
}
test('oauth rejects unconfigured and unregistered hosts',async()=>{
  assert.equal((await app.fetch(new Request(host),{})).status,503);
  assert.equal((await app.fetch(new Request('https://other.invalid/login'),env)).status,503);
});
test('oauth fails closed before exchange',async t=>{
  const fn=t.mock.method(globalThis,'fetch',async()=>{throw Error()});
  const {cookie,path}=await begin();
  for(const r of [await call(path),await call(path+'&code=b',cookie),await call(path+'&error=denied',cookie),await call(path,cookie+'x')]) assert.equal(r.status,400);
  assert.equal(fn.mock.callCount(),0);
});
test('oauth checks grant without disclosing tokens or requesting profile',async t=>{
  const fn=t.mock.method(globalThis,'fetch',async()=>Response.json({access_token:'test-grant',refresh_token:'test-renew',scope:'user.profile.readable',token_type:'Bearer'}));
  const {cookie,path}=await begin();
  const r=await call(path,cookie);
  assert.equal(r.status,200);
  assert.equal(fn.mock.callCount(),1);
  const [url,init]=fn.mock.calls[0].arguments;
  assert.equal(url,'https://www.workbuddy.cn/openapi/v2/token');
  assert.equal(init.redirect,'error');
  assert.equal(init.body.get('redirect_uri'),env.WB_REDIRECT_URI);
  assert.match(r.headers.get('set-cookie'),/Max-Age=0/);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.doesNotMatch(await r.text(),/test-grant|test-renew|fake-code|fake-only/);
});
test('oauth errors never echo provider details',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw Error('sensitive-example')});
  const {cookie,path}=await begin();
  const r=await call(path,cookie);
  assert.equal(r.status,502);
  assert.doesNotMatch(await r.text(),/sensitive-example/);
});

test('reject unexpected grant scope, token type or empty grant',async t=>{
  for (const change of [{scope:'other'}, {token_type:'other'}, {access_token:'   '}]) {
    const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({
      access_token:'synthetic',scope:'user.profile.readable',token_type:'Bearer',...change
    }));
    const {cookie,path}=await begin();
    const response=await call(path,cookie);
    assert.equal(response.status,502);
    assert.match(response.headers.get('set-cookie'),/Max-Age=0/);
    mock.mock.restore();
  }
});

test('landing page offers a local login link without disclosing config', async () => {
  const r = await call('/');
  assert.match(r.headers.get('content-type'), /text\/html/);
  const html = await r.text();
  assert.match(html, /href="\/login"/);
  assert.match(html, /不会启用签到/);
  assert.doesNotMatch(html, /demo|fake-only|<script/);
  assert.equal((await app.fetch(new Request(host), {...env, WB_CLIENT_SECRET:' '})).status,503);
});

test('cancellation, conflicting responses and stale tabs never exchange codes', async t => {
  const fn=t.mock.method(globalThis,'fetch',async()=>{throw Error()});
  const {cookie,path}=await begin();
  const second=await begin();
  const cancelled=path.replace('code=fake-code','error=access_denied&error_description=private-example');
  for(const [url,c,expected] of [
    [cancelled,cookie,/已取消授权/], [path,second.cookie,/验证已失效/],
    [path+'&error=access_denied',cookie,/回调无效/], [path.replace('fake-code','%20'),cookie,/回调无效/]
  ]) {
    const r=await call(url,c);
    assert.equal(r.status,400);
    const html=await r.text();
    assert.match(html,expected);
    assert.doesNotMatch(html,/private-example|fake-code/);
    assert.equal(r.headers.get('referrer-policy'),'no-referrer');
  }
  assert.equal(fn.mock.callCount(),0);
});

test('old callback preserves the new browser state', async () => {
  const old=await begin();
  const current=await begin();
  const r=await call(old.path,current.cookie);
  assert.equal(r.status,400);
  assert.equal(r.headers.has('set-cookie'),false);
});
