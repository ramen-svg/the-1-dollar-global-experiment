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
test('legacy live settings stay closed even with complete disclosures',async()=>{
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
 assert.deepEqual(await r.json(),{mode:'closed'});
});
const source=name=>readFileSync(new URL('../../'+name,import.meta.url),'utf8');
async function page(host=preview,configs=[{mode:'sandbox',button:null}],name='giving',failures=0,path='/donate-lab'){
 const calls=[],scripts=[],options=[],els={};
 const node=id=>els[id]??={dataset:{},value:'1',setAttribute(){}};
 const location=new URL(host+path+'?mode=production&lang=vi&token=omit');
 const ctx={location,URL,URLSearchParams,setTimeout,clearTimeout,AbortSignal,
  document:{documentElement:{},querySelectorAll:()=>[],getElementById:node,createElement:()=>({}),head:{appendChild:s=>{scripts.push(s.src);if(failures-->0)s.onerror();else s.onload()}}},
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
 node('accountType').value='business';node('accountType').onchange();
 node('testID').value=id;node('testID').oninput();
 await Promise.all([node('connect').onclick(),node('connect').onclick()]);
 assert.deepEqual(scripts,['https://www.paypalobjects.com/donate/sdk/donate-sdk.js']);
 assert.equal(options.length,1);assert.equal(options[0].env,'sandbox');assert.equal(options[0].hosted_button_id,id);
 options[0].onComplete({tx:'do-not-store',amt:'1000',st:'Completed'});
 assert.equal(calls.length,1);assert.doesNotMatch(node('state').textContent,/1000|do-not-store/);
 assert.match(node('state').textContent,/Không chuyển tiền thật/);
});
test('the lab rejects live configuration, stale credentials and wrong hosts',async()=>{
 const cfg={mode:'production',button:id,details};
 for(const [origin,initial] of [[preview,cfg],[live,{mode:'sandbox',button:id}],[live,cfg]]){
  const p=await page(origin,[initial,initial]);await p.node('connect').onclick();await p.node('probe').onclick();
  assert(!p.scripts.length);assert(p.node('setup').hidden);assert(p.node('demo').hidden);
 }
});
test('estimates use whole cents and do not change test totals or country plan',async()=>{
 const {node}=await page(preview,[],'sandbox');
 for(const [value,a,b] of [['1','$0.66','$0.89'],['5','$4.48','$4.65'],['0.01','—','—'],['12,75','$11.89','$11.93'],['10x','—','—']]){
  node('custom').value=value;node('custom').oninput();assert.equal(node('netStandard').textContent,a);assert.equal(node('netMicro').textContent,b);
 }
});
const personal='TESTPAYER2345';
const release={...data,PAYPAL_LIVE_DONATE_BUTTON_ID:undefined,PAYPAL_LIVE_PAYER_ID:personal};
test('personal recipients are explicitly scoped, without email, secret or ambiguous fallback',async()=>{
 const env={...release,PAYPAL_SANDBOX_PAYER_ID:'TESTPAYER6789',PAYPAL_SANDBOX_SECRET:'not-for-display'};
 assert.deepEqual(await req(preview,env).json(),{mode:'sandbox',payerId:'TESTPAYER6789'});
 assert.deepEqual(await req(live,env).json(),{mode:'closed'});
 for(const value of ['test@mail.org','TESTPAYER0123','TESTPAYER23IO',personal+'Q','<invalid>']){
  assert.deepEqual(await req(live,{...release,PAYPAL_LIVE_PAYER_ID:value}).json(),{mode:'closed'});
  assert.deepEqual(await req(preview,{PAYPAL_SANDBOX_PAYER_ID:value}).json(),{mode:'closed'});
 }
 for(const extra of [{PAYPAL_SANDBOX_PAYER_ID:personal},{PAYPAL_SANDBOX_DONATE_BUTTON_ID:personal},{PAYPAL_LIVE_DONATE_BUTTON_ID:id},{GIVING_RELEASE:''},{GIVING_PUBLIC_DETAILS:'{}'}]){
  assert.deepEqual(await req(live,{...release,...extra}).json(),{mode:'closed'});
 }
 assert.deepEqual(await req(preview,{...env,PAYPAL_SANDBOX_DONATE_BUTTON_ID:id}).json(),{mode:'closed'});
});
test('manual personal ID stays in Sandbox and the contributor selects an amount in USD',async()=>{
 const {node,options,calls,scripts}=await page();
 node('accountType').value='personal';node('accountType').onchange();
 for(const value of ['test@mail.org',personal+'X',id,'1234567890123']){
  node('testID').value=value;node('testID').oninput();await node('connect').onclick();
  assert.equal(node('connect').disabled,true);assert.equal(scripts.length,0);
 }
 node('testID').value=personal.toLowerCase();node('testID').oninput();
 await Promise.all([node('connect').onclick(),node('connect').onclick()]);
 assert.equal(options.length,1);
 const opt=options[0];assert.equal(opt.env,'sandbox');assert.equal(opt.business,personal);
 assert.equal(opt.currency_code,'USD');assert(!('amount' in opt));assert(!('hosted_button_id' in opt));
 opt.onComplete({st:'Completed',tx:'sensitive',amt:'900'});
 assert.deepEqual(calls,[['/api/giving','omit']]);assert.doesNotMatch(node('state').textContent,/sensitive|900/);
});
test('PayPal connectivity loads a single SDK on demand, recovers and never starts an order',async()=>{
 const {node,options,calls,scripts}=await page(preview,undefined,'giving',1);
 assert.equal(scripts.length,0);await node('probe').onclick();assert.match(node('probeState').textContent,/Chưa tải/);
 await Promise.all([node('probe').onclick(),node('probe').onclick()]);
 assert.equal(scripts.length,2);assert.equal(options.length,0);assert.equal(calls.length,1);
 assert.match(node('probeState').textContent,/Chưa xác minh/);node('lang').onclick();assert.match(node('probeState').textContent,/No account/);
 node('accountType').value='personal';node('testID').value=personal;
 await node('connect').onclick();assert.equal(scripts.length,2);assert.equal(options.length,1);
});
test('production cannot connect even with a previously valid Payer ID',async()=>{
 const cfg={mode:'production',payerId:personal,details};
 for(const [origin,initial,second] of [[live,cfg,{mode:'closed'}],[live,cfg,{...cfg,payerId:'TESTPAYER6789'}],[live,{...cfg,button:id}],[preview,cfg],[preview,{mode:'sandbox',button:id,payerId:personal}],[live,{mode:'sandbox',payerId:personal}]]){
  const p=await page(origin,[initial,second]);await p.node('probe').onclick();await p.node('connect').onclick();
  assert(!p.scripts.length);assert(!p.options.length);
 }
 const p=await page(live,[cfg,cfg]);assert(p.node('demo').hidden);await p.node('probe').onclick();assert(!p.scripts.length);
 p.node('testID').value='TESTPAYER6789';await p.node('connect').onclick();
 assert(!p.options.length);assert(!p.scripts.length);assert(!p.calls.length);
 const t=await page(preview,[{mode:'sandbox',payerId:personal}]);assert(t.node('inputRow').hidden);
 await t.node('connect').onclick();assert.equal(t.options[0].env,'sandbox');assert.equal(t.options[0].business,personal);
});
test('the no-ID path preserves language and drops all incoming identifiers',async()=>{
 const p=await page();
 assert.equal(p.node('quick').href,'/checkout?lang=vi');
 assert(!p.node('advanced').hidden);assert(!p.node('setup').open);
 p.node('lang').onclick();assert.equal(p.node('quick').href,'/checkout');
 assert.equal(p.scripts.length,0);
 const ready=await page(preview,[{mode:'sandbox',payerId:personal}]);
 assert(ready.node('advanced').hidden);assert(ready.node('setup').open);
 const closed=await page(live,[]);assert(closed.node('demo').hidden);assert(closed.node('setup').hidden);
});
test('a cached document cannot start a payment with a newer script',()=>{
 const els={title:{},notice:{}};
 vm.runInNewContext(source('giving.js'),{document:{getElementById:id=>els[id]||null}});
 assert.match(els.title.textContent,/tải lại/);
 assert.match(els.notice.textContent,/Chưa bắt đầu/);
});
test('the payment templates include every required control and unique IDs',()=>{
 for(const [template,script] of [['donate-lab','giving'],['checkout','sandbox']]){
  const html=source(template+'.html'),js=source(script+'.js');
  const ids=[...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(ids.length,new Set(ids).size);
  for(const [,id] of js.matchAll(/(?:by|\$)\('([^']+)'\)/g))assert(ids.includes(id),id);
  assert(html.includes('src="/'+script+'.js?v='));
  assert(!html.includes('src="https://www.paypal'));
  assert(html.includes('name="referrer" content="no-referrer"'));
 }
});
test('old public and alternate paths never initialize even the Sandbox',async()=>{
 for(const path of ['/give','/give.html','/','/donate-lab/','/checkout']){
  const p=await page(preview,[{mode:'sandbox',button:id}],'giving',0,path);
  await p.node('probe').onclick();await p.node('connect').onclick();
  assert(!p.calls.length);assert(!p.options.length);assert(!p.scripts.length);
 }
});
test('kitchen outreach uses an explicit click and a clean destination in both languages',async()=>{
 const html=source('give.html');
 assert.doesNotMatch(html,/paypal|donate-lab|checkout|<form|<iframe|fetch\(|localStorage|document\.cookie/i);
 const code=html.split('<script>')[1].split('</script>')[0];
 for(const lang of ['en','vi'])for(const host of [live,preview,live+'.example.org']){
  const nodes={},copied=[];
  for(const [,id] of html.matchAll(/ id="([^"]+)"/g))nodes[id]={textContent:'message',dataset:{}};
  const document={getElementById:id=>nodes[id],querySelectorAll:()=>[],documentElement:{}};
  const location=new URL(host+'/give?lang='+lang+'&ref=SECRET1234&other=private#details');
  vm.runInNewContext(code,{document,location,URLSearchParams,navigator:{clipboard:{writeText:async t=>copied.push(t)}}});
  assert.equal(copied.length,0);
  assert.equal(nodes.quote.href,lang==='vi'?'/?lang=vi#reply':'/#reply');
  assert.equal(nodes.letter.href,lang==='vi'?'/?lang=vi#kitchen':'/#kitchen');
  await nodes.copy.onclick();
  const expected=(host===live?live:preview)+'/?'+(lang==='vi'?'lang=vi&':'')+'utm_source=partner#reply';
  assert.deepEqual(copied,['message\n\n'+expected]);
  assert.equal(nodes.plain.value,copied[0]);assert(!nodes.manual.hidden);
 }
});
test('public support destinations and test pages stay separate',()=>{
 const html=source('index.html');
 assert.match(html,/id="supportLink"/);
 assert.doesNotMatch(html,/donate-lab|paypalobjects|\/api\/giving/);
 for(const id of ['record','kitchen','forward','reply','dataPolicy'])assert(html.includes('id="'+id+'"'));
 assert(source('sandbox.js').includes('/donate-lab'));
 assert.doesNotMatch(source('giving.js'),/['"]production['"]/);
 assert.doesNotMatch(source('functions/api/giving.js'),/PAYPAL_LIVE_|GIVING_RELEASE/);
});
test('a denied clipboard opens a selectable message with its quote URL intact',async()=>{
 const html=source('give.html');
 const nodes={};
 for(const [,id] of html.matchAll(/ id="([^"]+)"/g))nodes[id]={textContent:'estimate',focus(){this.focused=true},select(){this.selected=true}};
 const document={documentElement:{},getElementById:id=>nodes[id]};
 const location=new URL(preview+'/give?ref=PRIVATE');
 vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{document,location,URLSearchParams,navigator:{}});
 await nodes.copy.onclick();
 assert(nodes.manual.open&&nodes.plain.focused&&nodes.plain.selected);
 assert.equal(nodes.plain.value,'estimate\n\n'+preview+'/?utm_source=partner#reply');
});
