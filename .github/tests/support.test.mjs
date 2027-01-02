import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {production, verifiedRoute} from '../../functions/_lib/funding.js';
import {handleSupport, onRequest} from '../../functions/api/support.js';
const en = {purpose:'Meals',budget:'A budget',fees:'Fees',minimum:'Minimum',surplus:'Surplus',refunds:'Refunds',reporting:'Report',contact:'Contact'};
const sample = {approved:true,revision:'sample-2027',expires:Date.now()+3600000,starts:Date.now()-1000,host:'partner.example',url:'https://partner.example/give/meals-100',currency:'USD',recipient:'Test kitchen',en,vi:{...en},internal:'private'};
const get = (suffix='', origin=production, method='GET') => new Request(origin+'/api/support'+suffix,{method});
test('unconfigured project accepts no money and cannot be enabled by legacy or query data',async()=>{
 const r=onRequest({request:get(),env:{PAYPAL_LIVE_PAYER_ID:'TESTPAYER2345',recipient:sample.url}});
 assert.deepEqual(await r.json(),{mode:'closed'});
 assert.equal(r.headers.get('Cache-Control'),'no-store');
 assert.equal(onRequest({request:get('?go=sample-2027&lang=vi')}).headers.get('Location'),'/support?lang=vi');
 assert.equal(handleSupport(get('',production,'POST'),sample).status,405);
});
test('only reviewed, current, complete disclosures are public on the exact production origin',async()=>{
 for (const test of [{approved:false},{revision:''},{recipient:''},{currency:'USD1'},{starts:Date.now()+50000},{expires:Date.now()-1},{host:'other.example'},{url:'https://partner.example/get-in-touch/'},{url:'http://partner.example/give'},{url:'https://partner.example.attacker.example/give'},{url:'https://user@partner.example/give'},{url:'https://partner.example/'},{url:'https://partner.example/give#test'},{vi:null}]) {
   assert.equal(verifiedRoute({...sample,...test}),null);
 }
 for(const lang of ['en','vi']) for(const k of Object.keys(en)) {
  assert.equal(verifiedRoute({...sample,[lang]:{...en,[k]:' '}}),null);
 }
 for(const origin of ['https://postcards.the-1-dollar-global-experiment.pages.dev',production+'.example']){
  assert.deepEqual(await handleSupport(get('',origin),sample).json(),{mode:'closed'});
 }
 const summary=await handleSupport(get(),sample).json();
 assert.equal(summary.mode,'direct');
 assert.equal(summary.internal,undefined);
 assert.equal(summary.url,undefined);
 assert.equal(summary.recipient,sample.recipient);
});
test('a handoff rechecks the release, drops all incoming parameters and never forwards a referrer',()=>{
 for (const lang of ['','&lang=vi']) {
  const q='?go=sample-2027'+lang;
  const ok=handleSupport(get(q),sample);
  assert.equal(ok.status,303);assert.equal(ok.headers.get('Location'),sample.url);
  assert.equal(ok.headers.get('Referrer-Policy'),'no-referrer');
  assert.equal(ok.headers.get('Cache-Control'),'no-store');
  for (const rejected of [handleSupport(get(q),sample,true),handleSupport(get(q),null),handleSupport(get(q),{...sample,revision:'changed123'}),
    handleSupport(get(q+'&ref=private'),sample),handleSupport(get(q+'&url=https://other.example'),sample)]) {
    assert.equal(rejected.headers.get('Location'),lang?'/support?lang=vi':'/support');
  }
 }
});
test('campaign page includes no third-party money form, cookies or automatic navigation',()=>{
 const source=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
 assert.doesNotMatch(source('support.html')+source('support.js'),/<form|<iframe|document\.cookie|localStorage|location\.assign|\.innerHTML|paypal|donate-lab/i);
 assert.match(source('support.js'),/credentials:'omit'/);
 for (const file of ['creators.html','index.html']) {
  assert.doesNotMatch(source(file),/Lời tiếng Anh|Giọng đọc tiếng Anh/);
  assert.match(source(file),/Lời và phụ đề tiếng Việt/);
  assert.match(source(file),/\/films\/one-plate-en.mp4/);
 }
});

test('Give.Asia goes only to the independent kitchen, with a bilingual notice before checkout',()=>{
 const html=readFileSync(new URL('../../support.html',import.meta.url),'utf8');
 const publicPage='https://give.asia/campaign/the-love-kitchen-from-food-waste-to-life-changing-meals';
 const section=html.match(/<section class="outside"[^>]*>([\s\S]*?)<\/section>/)[1];
 const links=[...section.matchAll(/<a [^>]*href="(https:[^"]+)"[^>]*>/g)];
 assert.deepEqual(links.filter(([,url])=>new URL(url).hostname==='give.asia').map(([,url])=>url),[publicPage,publicPage+'/donate']);
 for (const [tag,url] of links) {
   const target=new URL(url);
   assert(['https://give.asia','https://help.give.asia'].includes(target.origin));
   assert(!target.search && !target.hash && !target.username && !target.password);
   assert.match(tag,/rel="external noopener noreferrer"/);
 }
 const before=section.split('id="give-kitchen"')[0];
 assert.match(before,/Food Bank Việt Nam/);
 assert.match(before,/chưa được tính vào mục tiêu 100 suất/);
 assert.match(before,/do not count toward our 100 meals/);
 assert.match(section,/aria-describedby="separate"/);
 assert.doesNotMatch(section,/api\/support|id="continue"|id="direct"|id="terms"/);
 assert.match(html,/<meta name="referrer" content="no-referrer">/);
});
