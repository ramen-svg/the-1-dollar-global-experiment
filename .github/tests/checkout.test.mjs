import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {onRequest} from '../../functions/api/paypal.js';
const host='https://postcards.the-1-dollar-global-experiment.pages.dev';
const env={PAYPAL_SANDBOX_CLIENT_ID:'test-client',PAYPAL_SANDBOX_SECRET:'mock',PAYPAL_SANDBOX_SESSION_KEY:'mock'.repeat(10)};
const orderId='ABC1234567890DEFG';
function req(data,cookie='',origin=host,keys=env,base=host){
 const request=new Request(base+'/api/paypal',{method:data?'POST':'GET',headers:{origin,cookie,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
 return onRequest({request,env:keys});
}
test('only the preview has checkout and secrets stay out of config',async()=>{
 assert.equal((await req(null,'',host,env,'https://example.org')).status,404);
 assert.deepEqual(await (await req(null)).json(),{ok:true,mode:'merchant-sandbox',client:'test-client'});
 assert.equal((await (await req(null,'',host,{})).json()).client,'sb');
 assert.equal((await req({action:'create',cents:25},'',host,{})).status,503);
 assert.equal((await req(null,'',host,{PAYPAL_SANDBOX_CLIENT_ID:'test'})).status,503);
});
test('accept only same-origin integer cents',async()=>{
 assert.equal((await req({action:'create',cents:250},'','https://example.org')).status,403);
 for(const cents of [0,1.1,-1,100000000,'100',null])assert.equal((await req({action:'create',cents})).status,400);
 assert.equal((await req({action:'create',cents:100,currency:'EUR'})).status,400);
});
for(const [cents,value] of [[1,'0.01'],[50,'0.50'],[100,'1.00'],[300,'3.00'],[500,'5.00'],[1000,'10.00'],[1275,'12.75'],[2500,'25.00'],[99999999,'999999.99']]){
 test('PayPal sandbox order USD '+value+' with replay and amount checks',async t=>{
  let received=value,status='APPROVED',hits=0,cur='USD',actual=value;
  t.mock.method(globalThis,'fetch',async(url,o)=>{
   assert.equal(new URL(url).origin,'https://api-m.sandbox.paypal.com');
   if(url.endsWith('/token'))return Response.json({access_token:'sandbox'});
   if(url.endsWith('/orders')){
    assert.deepEqual(JSON.parse(o.body).purchase_units[0].amount,{currency_code:'USD',value});
    return Response.json({id:orderId,status:'CREATED'});
   }
   const captured={id:orderId,intent:'CAPTURE',status:'COMPLETED',purchase_units:[{amount:{currency_code:cur,value:received},payments:{captures:[{status:'COMPLETED',id:'TESTCAPTURE',amount:{currency_code:cur,value:actual}}]}}]};
   if(url.endsWith('/capture')){hits++;assert.equal(o.headers['PayPal-Request-Id'],'the1-'+orderId);return Response.json(captured)}
   return Response.json({...captured,status});
  });
  const r=await req({action:'create',cents});assert.equal(r.status,201);const cookie=r.headers.get('set-cookie').split(';')[0];
  const details={action:'capture',id:orderId,cents};
  assert.equal((await req(details)).status,403);
  assert.equal((await req({...details,cents:cents===1?2:cents-1},cookie)).status,403);
  assert.equal((await req({...details,id:'D'+orderId},cookie)).status,403);
  received='999.13';assert.equal((await req(details,cookie)).status,409);
  received=value;cur='EUR';assert.equal((await req(details,cookie)).status,409);
  cur='USD';status='CREATED';assert.equal((await req(details,cookie)).status,409);
  status='APPROVED';assert.equal(hits,0);
  const result=await req(details,cookie);assert.deepEqual(await result.json(),{ok:true,id:orderId,sandbox:true,completed:true,cents});
  status='COMPLETED';assert.equal((await req(details,cookie)).status,200);assert.equal(hits,1);
  actual='0.00';assert.equal((await req(details,cookie)).status,409);
 });
}
function ui(){
 const els={},choices=[1,3,5,10].map(v=>({dataset:{usd:String(v)},setAttribute(){}}));
 const el=id=>els[id]??={dataset:{},setAttribute(){},value:'1'};
 let options;
 const context={location:new URL(host+'/checkout?lang=vi'),URL,URLSearchParams,AbortSignal,setTimeout,clearTimeout,
 document:{documentElement:{},getElementById:el,querySelectorAll:s=>s==='[data-usd]'?choices:[],createElement:()=>({}),head:{appendChild(s){assert.equal(new URL(s.src).searchParams.get('client-id'),'sb');s.onload()}}},
 fetch:async()=>Response.json({ok:true,mode:'shared-sandbox',client:'sb'}),
 paypal:{FUNDING:{PAYPAL:'paypal'},Buttons:o=>{options=o;return {isEligible:()=>true,render(){}}}}};
 context.window=context;
 vm.runInNewContext(readFileSync(new URL('../../sandbox.js',import.meta.url),'utf8'),context);
 return {el,choices,opts:()=>options};
}
test('custom dollar input, preset amounts and invalid formats',()=>{
 const {el,choices}=ui();
 for(const ch of choices){ch.onclick();assert.equal(el('total').textContent,'$'+ch.dataset.usd+'.00')}
 for(const x of ['-1','0','1e3','3.123','abc','1,23,0','']){el('custom').value=x;el('custom').oninput();assert(el('start').disabled)}
 for(const x of ['12.75','12,75']){el('custom').value=x;el('custom').oninput();assert.equal(el('total').textContent,'$12.75')}
});
for(const state of ['success','cancel','mismatch','pending'])test('shared sandbox '+state,async()=>{
 const {el,opts}=ui();
 el('custom').value='9,25';await el('start').onclick();
 assert(el('state').textContent.includes('9.25'));
 let count=0;
 const actions={order:{create:async o=>{assert.equal(o.purchase_units[0].amount.value,'9.25');return orderId},capture:async()=>{count++;return {id:orderId,status:'COMPLETED',purchase_units:[{payments:{captures:[{id:'demo',status:state==='pending'?'PENDING':'COMPLETED',amount:{currency_code:'USD',value:state==='mismatch'?'9.24':'9.25'}}]}}]}}}};
 await opts().createOrder({},actions);
 if(state==='cancel')opts().onCancel();
 await Promise.all([1,2].map(()=>opts().onApprove({orderID:orderId},actions)));
 assert.equal(count,state==='cancel'?0:1);
 assert(el('state').textContent.includes(state==='success'?'đã xác nhận 9.25':state==='cancel'?'Đã hủy':'Chưa xác nhận'))
});
test('reset amount is available before order creation and hidden after the order starts',async()=>{
 const {el,opts}=ui();
 assert(el('editAmount').hidden);
 await el('start').onclick();assert.equal(el('editAmount').hidden,false);
 await opts().createOrder({},{order:{create:async()=>orderId}});
 assert(el('editAmount').hidden);
 opts().onCancel();assert(el('editAmount').hidden);assert(!el('again').hidden);
});
