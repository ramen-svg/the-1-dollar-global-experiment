import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {onRequest} from '../../functions/api/giving.js';
const live='https://the-1-dollar-global-experiment.pages.dev';
const preview='https://postcards.the-1-dollar-global-experiment.pages.dev';
const id='TESTDEMO00001';
const fixture=Object.fromEntries(['recipient','use','fees','surplus','refunds','reporting','contact'].map(f=>[f,'test '+f]));
const details={vi:{...fixture},en:{...fixture}};
const data={GIVING_RELEASE:'first-100-meals-approved-v1',PAYPAL_LIVE_DONATE_BUTTON_ID:id,GIVING_PUBLIC_DETAILS:JSON.stringify(details)};
const req=(host,env={},method='GET')=>onRequest({request:new Request(host+'/api/giving?mode=production&button='+id,{method}),env});
test('no public money flow via Preview, build aliases, partial configurations or URL overrides',async()=>{
 assert.deepEqual(await req(preview,data).json(),{mode:'sandbox',button:null});
 for(const i of [live,'https://example.org','https://build.the-1-dollar-global-experiment.pages.dev']){
   assert.deepEqual(await req(i,{}).json(),{mode:'closed'});
   if(i!==live)assert.deepEqual(await req(i,data).json(),{mode:'closed'});
 }
 for(const k in data)assert.equal((await req(live,{...data,[k]:''}).json()).mode,'closed');
 assert.equal(req(live,data,'POST').status,405);
 assert.equal((await req(live,{...data,PAYPAL_SANDBOX_DONATE_BUTTON_ID:id}).json()).mode,'closed');
});
test('both languages, one recipient and a complete public disclosure are required',async()=>{
 for(const [lang,section] of Object.entries(details)){
  for(const k of Object.keys(section)){
   const d={...details,[lang]:{...section,[k]:''}};
   assert.equal((await req(live,{...data,GIVING_PUBLIC_DETAILS:JSON.stringify(d)}).json()).mode,'closed');
  }
 }
 for(const r of ['<script>','other recipient']){
  const d={...details,vi:{...details.vi,recipient:r}};
  assert.equal((await req(live,{...data,GIVING_PUBLIC_DETAILS:JSON.stringify(d)}).json()).mode,'closed');
 }
 const r=req(live,{...data,PAYPAL_SANDBOX_SECRET:'secret',GIVING_PUBLIC_DETAILS:JSON.stringify({...details,extra:'other'})});
 assert.equal(r.headers.get('cache-control'),'no-store');
 assert.deepEqual(await r.json(),{mode:'production',button:id,details});
});
const source=name=>readFileSync(new URL('../../'+name,import.meta.url),'utf8');
async function page(host=preview,configs=[{mode:'sandbox',button:null}],name='giving'){
 const calls=[],scripts=[],options=[],els={};
 const node=id=>els[id]??={dataset:{},value:'1',setAttribute(){}};
 const location=new URL(host+'/give?mode=production&lang=vi&token=omit');
 const ctx={location,URL,URLSearchParams,setTimeout,clearTimeout,AbortSignal,
  document:{documentElement:{},querySelectorAll:()=>[],getElementById:node,createElement:()=>({}),head:{appendChild:s=>{scripts.push(s.src);s.onload()}}},
  PayPal:{Donation:{Button:opt=>{options.push(opt);return {render(s){assert.equal(s,'#pay')}}}}},
  fetch:async(url,init)=>{calls.push([url,init.credentials]);return Response.json(configs.shift()??{mode:'closed'})}};
 ctx.window=ctx;
 vm.runInNewContext(source(name+'.js'),ctx);
 await new Promise(r=>setImmediate(r));
 return {node,options,scripts,calls};
}
test('PayPal is loaded only by request, using an isolated test ID with no live callback credit',async()=>{
 const {node,options,scripts,calls}=await page();
 assert.deepEqual(calls,[['/api/giving','omit']]);assert(!scripts.length);
 for(const value of ['','not an ID','<wrong>','XX@example.org']){
  node('testID').value=value;node('testID').oninput();await node('connect').onclick();assert(!scripts.length);
 }
 node('testID').value=id;node('testID').oninput();
 await Promise.all([node('connect').onclick(),node('connect').onclick()]);
 assert.deepEqual(scripts,['https://www.paypalobjects.com/donate/sdk/donate-sdk.js']);
 assert.equal(options.length,1);assert.equal(options[0].env,'sandbox');assert.equal(options[0].hosted_button_id,id);
 options[0].onComplete({tx:'do-not-store',amt:'1000',st:'Completed'});
 assert.equal(calls.length,1);assert.doesNotMatch(node('state').textContent,/1000|do-not-store/);
 assert.match(node('state').textContent,/Không chuyển tiền thật/);
});
test('live setup cannot start on preview and is rechecked before connecting',async()=>{
 const cfg={mode:'production',button:id,details};
 for(const [origin,initial] of [[preview,cfg],[live,{mode:'sandbox',button:id}],[live,cfg]]){
  const p=await page(origin,[initial]);await p.node('connect').onclick();assert(!p.scripts.length);
 }
 const p=await page(live,[cfg,cfg]);p.node('testID').value='OTHERDEMO0002';await p.node('connect').onclick();
 assert.equal(p.options[0].env,'production');assert.equal(p.options[0].hosted_button_id,id);
 p.options[0].onComplete({st:'Completed',amt:'9000'});assert.match(p.node('state').textContent,/không xác nhận/);assert.equal(p.calls.length,2);
});
test('estimates use whole cents and do not change test totals or country plan',async()=>{
 const {node}=await page(preview,[],'sandbox');
 for(const [value,a,b] of [['1','$0.66','$0.89'],['5','$4.48','$4.65'],['0.01','—','—'],['12,75','$11.89','$11.93'],['10x','—','—']]){
  node('custom').value=value;node('custom').oninput();assert.equal(node('netStandard').textContent,a);assert.equal(node('netMicro').textContent,b);
 }
});
