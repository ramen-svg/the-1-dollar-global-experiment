// Offline full path. The page, Pages handlers, cookie signatures and schema are the deployed code.
// Only the DOM, D1 adapter and external Turnstile service are simulated. No network or live records.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import vm from 'node:vm';
import {onRequestGet as config} from '../../functions/api/config.js';
import {onRequestPost as participate} from '../../functions/api/participate.js';
import {onRequestGet as stats} from '../../functions/api/stats.js';
const load=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
const html=load('registration.html'),js=html.split('<script>')[1].split('</script>')[0];
const origin='https://feature-free-participation-s.the-1-dollar-global-experiment.pages.dev';
const flush=()=>new Promise(r=>setImmediate(r));
test('rejected challenge → recovery → record → repeat browser → referral, on an isolated database',async t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(load('database/migrations/0001_create_participants.sql'));
 const env={DB:{prepare(sql){
  const stmt=db.prepare(sql);let args=[];
  return {bind(...a){args=a;return this},run(){return stmt.run(...args)},first(){return stmt.get(...args)}};
 }},TURNSTILE_SITE_KEY:'local',TURNSTILE_SECRET_KEY:'local',PARTICIPANT_COOKIE_SECRET:randomBytes(32).toString('hex')};
 const calls=[],checks=[];
 const totals=async()=>stats({env}).then(r=>r.json());
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  const {response}=JSON.parse(opts.body);checks.push(response);
  return Response.json({success:response!=='rejected',hostname:new URL(origin).hostname,action:'participate'});
 });
 async function browser(cookie='',ref=''){
  const el={},widgets=[];
  for (const [,id] of html.matchAll(/ id="([^"]+)"/g))el[id]={dataset:{},value:'',setAttribute(k,v){this[k]=v},replaceChildren(){}};
  const document={documentElement:{},getElementById:id=>el[id],querySelectorAll:()=>[]};
  const context={document,location:new URL(origin+'/registration?lang=vi'+(ref?'&ref='+ref:'')),URL,URLSearchParams,AbortSignal,
   turnstile:{render(_,options){widgets.push(options);return widgets.length},remove(){}},
   fetch:async(path,options)=>{
    if(path==='/api/config')return config({env});
    assert.equal(path,'/api/participate');assert.equal(options.method,'POST');
    const request=new Request(origin+path,{...options,headers:{...options.headers,Origin:origin,Cookie:cookie}});
    const r=await participate({env,request});calls.push(r.status);
    if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
    return r;
   }};
  context.window=context;vm.runInNewContext(js,context);await flush();
  el.agree.checked=true;el.agree.onchange();
  return {el,widgets,cookie:()=>cookie,submit:()=>el.form.onsubmit({preventDefault(){}})};
 }
 const one=await browser();
 one.widgets[0]['error-callback']('600010');await one.submit();
 assert.equal((await totals()).registeredBrowsers,0);assert.deepEqual(calls,[]);assert.deepEqual(checks,[]);
 one.el.retry.onclick();one.widgets[0].callback('stale');await one.submit();assert.deepEqual(calls,[]);
 one.widgets[1].callback('rejected');await one.submit();assert.deepEqual(calls,[403]);assert.equal((await totals()).registeredBrowsers,0);
 one.el.retry.onclick();one.widgets[2].callback('accepted');await Promise.all([one.submit(),one.submit()]);
 assert.deepEqual(calls,[403,201]);assert(one.cookie());assert.equal((await totals()).registeredBrowsers,1);
 const referral=new URL(one.el.url.value).searchParams.get('ref');assert.match(referral,/^[A-Z0-9]{10}$/);
 const same=await browser(one.cookie());same.widgets[0].callback('returning');await same.submit();
 assert.equal(one.el.url.value,same.el.url.value);assert.equal((await totals()).registeredBrowsers,1);
 const friend=await browser('',referral);friend.widgets[0].callback('friend');await friend.submit();
 assert.deepEqual(calls,[403,201,200,201]);assert.deepEqual(checks,['rejected','accepted','returning','friend']);
 const summary=await totals();assert.equal(summary.registeredBrowsers,2);assert.equal(summary.referredRegistrations,1);
});
