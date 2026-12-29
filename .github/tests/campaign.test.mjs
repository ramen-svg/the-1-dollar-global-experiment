import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const code=html.split('<script>')[1].split('</script>')[0];
function simulate(lang='en'){
 const nodes={},calls=[],clipboard=[];
 for(const [,id] of html.matchAll(/ id="([^"]+)"/g)){
  nodes[id]={dataset:{},setAttribute(k,v){this[k]=v},addEventListener(){},value:'',showModal(){this.open=true},replaceChildren(...kids){this.children=kids}};
 }
 const open=['budget','creators','kitchen','invite'].map(open=>({dataset:{open}}));
 const clip=['creators','kitchen','invite'].map(clip=>({dataset:{clip}}));
 const doc={documentElement:{},getElementById:id=>nodes[id],createElement:()=>({dataset:{}}),querySelectorAll:s=>({'[data-open]':open,'[data-clip]':clip}[s]||[])};
 nodes.postcard.getContext=()=>new Proxy({measureText:t=>({width:t.length*40})},{get:(o,k)=>o[k]||(()=>{})});
 const context={URL,URLSearchParams,AbortSignal,setTimeout(){},clearTimeout(){},location:new URL('https://postcards.the-1-dollar-global-experiment.pages.dev/?lang='+lang+'&ref=12345678&private=hiddenValue#join'),document:doc,navigator:{clipboard:{writeText:async t=>clipboard.push(t)}},fetch:async path=>{calls.push(path);return Response.json({ok:true,registeredBrowsers:1,referredRegistrations:0})}};
 vm.runInNewContext(code,context);
 return {n:nodes,calls,clipboard,open:id=>open.find(b=>b.dataset.open===id).onclick(),copy:id=>clip.find(b=>b.dataset.clip===id).onclick()};
}
test('all internal links resolve and the campaign does not load PayPal',()=>{
 const ids=Array.from(html.matchAll(/ id="([^"]+)"/g),x=>x[1]);
 assert.equal(ids.length,new Set(ids).size);
 for(const [,id] of html.matchAll(/(?:href="#|data-open=")([^"]+)"/g))assert(ids.includes(id),id);
 assert(!html.includes('paypal.com/sdk'));
 assert(html.includes('AI illustration')&&html.includes('Donations are closed'));
});
test('planner for 10, 100 and custom counts includes one-time transport exactly once',()=>{
 const {n,open,calls}=simulate('vi');
 n.baseCosts.onclick();open('budget');
 assert.equal(n.total.textContent,'200.000 ₫');
 assert.match(n.omitted.textContent,/hộp/);
 n.target.onclick();assert.equal(n.total.textContent,'2.000.000 ₫');
 n.pack.value='1.500';n.food.value='21,000';n.extras.value='50 000';n.extras.oninput();
 assert.equal(n.total.textContent,'2.300.000 ₫');assert.equal(n.omitted.textContent,'');
 n.qty.value='12';n.qty.oninput();assert.equal(n.total.textContent,'320.000 ₫');
 assert.deepEqual(calls,['/api/stats']);
});
test('invalid planner inputs block print and estimates until fixed',()=>{
 const {n}=simulate();
 for(const [key,value] of [['qty','101'],['qty','0'],['qty','5.5'],['food',''],['food','-10'],['food','1e3'],['pack','0.1'],['extras','1,200.000']]){
  n.baseCosts.onclick();n[key].value=value;n[key].oninput();
  assert.equal(n.total.textContent,'—',value);assert(n.printCosts.disabled);
 }
 n.baseCosts.onclick();assert.equal(n.total.textContent,'200,000 ₫');assert(!n.printCosts.disabled);
});
test('drafts stay local, require explicit copy and omit inherited private data',async()=>{
 const {n,open,copy,calls,clipboard}=simulate('vi');
 assert(n.participation.open);
 for(const id of ['kitchen','creators','invite']){
  open(id);assert(n[id].open);assert.match(n[id+'Draft'].value,/lang=vi/);
  assert.doesNotMatch(n[id+'Draft'].value,/hiddenValue|12345678/);
 }
 assert.equal(clipboard.length,0);
 n.kitchenDraft.value='Xin chào';await copy('kitchen');assert.deepEqual(clipboard,['Xin chào']);
 assert.deepEqual(calls,['/api/stats']);
});
test('kitchen can reply to the sender without submitting an estimate or menu',async()=>{
 const {n,open,calls,clipboard}=simulate('vi');
 open('kitchen');assert.match(n.kitchenDraft.value,/utm_source=partner#reply/);
 n.rq.value='10';n.mealName.value='Cơm gà';n.rf.value='20.000';n.rp.value='1500';n.re.value='50 000';
 n.rf.oninput();await n.replyCopy.onclick();
 assert.match(clipboard[0],/265.000 ₫/);assert.match(clipboard[0],/Cơm gà/);
 n.rp.value='';n.rp.oninput();assert.match(n.replyPreview.textContent,/250.000 ₫/);
 assert.match(n.replyPreview.textContent,/chưa báo giá/);
 n.replyReset.onclick();assert.equal(n.mealName.value,'');assert(n.replyCopy.disabled);
 await n.replyCopy.onclick();assert.equal(clipboard.length,1);
 assert.deepEqual(calls,['/api/stats']);
});
