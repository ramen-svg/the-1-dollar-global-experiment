import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const script=html.split('<script>')[1].split('</script>')[0];
const base='https://postcards.the-1-dollar-global-experiment.pages.dev/';
function page({native=true,files=true,cancel=false,failed=false,language='vi'}={}){
 const nodes={},shared=[],clipboard=[],requests=[];
 for(const [,id] of html.matchAll(/ id="([^"]+)"/g))nodes[id]={dataset:{},setAttribute(){},addEventListener(){},value:''};
 nodes.postcard.getContext=()=>new Proxy({measureText:t=>({width:t.length*30})},{get:(o,k)=>o[k]||(()=>{})});
 nodes.postcard.toDataURL=()=>'data:image/png;base64,iVBORw0KGgo=';
 nodes.form.replaceChildren=()=>{delete nodes.send};
 const nav={clipboard:{writeText:async v=>clipboard.push(v)}};
 if(native){
  nav.canShare=p=>files&&p.files?.[0].type==='image/png';
  nav.share=async p=>{shared.push(p);if(cancel||failed)throw Object.assign(new Error(),{name:cancel?'AbortError':'NotAllowedError'})};
 }
 const doc={getElementById:id=>nodes[id],documentElement:{},querySelectorAll:s=>s==='[data-v]'?[nodes.shareBtn]:[],createElement:()=>({dataset:{}})};
 const ctx={document:doc,navigator:nav,location:new URL(base+'?ref=12345678&private=x&utm_source=press&lang='+language),URL,URLSearchParams,AbortSignal,File,atob,setTimeout(){},clearTimeout(){},fetch:async path=>{requests.push(path);return Response.json({ok:true,registeredBrowsers:0,referredRegistrations:0})}};
 vm.runInNewContext(script,ctx);
 nodes.answer.value='a cup of tea!';nodes.answer.oninput();
 return {nodes,shared,clipboard,requests};
}
test('native share attaches the local card and a clean reply link once',async()=>{
 const {nodes,shared,requests}=page();
 await Promise.all([nodes.shareBtn.onclick(),nodes.shareBtn.onclick()]);
 assert.equal(shared.length,1);
 assert.equal(shared[0].files[0].name,'one-dollar-postcard.png');
 assert.equal(shared[0].files[0].size,8);
 assert.equal(shared[0].url,base+'?utm_source=share&lang=vi#share');
 assert.match(shared[0].text,/a cup of tea! Ở/);
 assert.deepEqual(requests,['/api/stats']);
 assert.equal(nodes.shareBtn.disabled,false);
});
test('text-only sharing does not include the private query or file',async()=>{
 const {nodes,shared}=page({files:false,language:'en'});
 await nodes.shareBtn.onclick();
 assert.equal(shared[0].files,undefined);
 assert.equal(shared[0].url,base+'?utm_source=share#share');
 assert.match(shared[0].text,/tea! What/);
});
test('desktop copy is explicit and does not carry incoming referral',async()=>{
 const {nodes,clipboard}=page({native:false});
 assert.equal(nodes.shareBtn.textContent,'Chép nội dung bưu thiếp');
 await nodes.shareBtn.onclick();
 assert.match(clipboard[0],/tea!/);assert.doesNotMatch(clipboard[0],/private|12345678|press/);
});
for(const condition of ['failed','cancel'])test(condition+' never writes clipboard or leaves button locked',async()=>{
 const {nodes,clipboard}=page({[condition]:true});
 await nodes.shareBtn.onclick();
 assert.equal(nodes.shareBtn.disabled,false);assert.deepEqual(clipboard,[]);
 if(condition==='failed')assert.match(nodes.toast.textContent,/PNG/);
});

// Exercise the inline form on the release origin with a fake provider and local responses.
const main='https://the-1-dollar-global-experiment.pages.dev/';
async function register(shareUrl,alreadyRegistered=false){
 const nodes={},copied=[],sent=[],posts=[];
 for(const [,id] of html.matchAll(/ id="([^"]+)"/g))nodes[id]={dataset:{},setAttribute(){},addEventListener(){},replaceChildren(){},value:''};
 nodes.postcard.getContext=()=>new Proxy({measureText:t=>({width:t.length*30})},{get:(o,k)=>o[k]||(()=>{})});
 let challenge;
 const ctx={
  document:{getElementById:id=>nodes[id],documentElement:{},querySelectorAll:s=>s==='[data-copy]'?[nodes.inviteCopy]:[],createElement:()=>({dataset:{}})},
  location:new URL(main+'?ref=INCOMING22&private=private&lang=vi#participation'),
  navigator:{clipboard:{writeText:async value=>copied.push(value)},share:async value=>sent.push(value)},
  turnstile:{render:(id,options)=>{challenge=options;return 1},remove(){}},
  URL,URLSearchParams,AbortSignal,setTimeout(){},clearTimeout(){},
  fetch:async(path,options)=>{
   if(path==='/api/config')return Response.json({registrationEnabled:true,turnstileSiteKey:'local-test'});
   if(path==='/api/stats')return Response.json({ok:true,registeredBrowsers:1,referredRegistrations:1});
   assert.equal(path,'/api/participate');
   posts.push(JSON.parse(options.body));
   return Response.json({ok:true,alreadyRegistered,registeredBrowsers:1,referralCode:'MYLINK2345',shareUrl});
  }
 };
 ctx.window=ctx;
 vm.runInNewContext(script,ctx);await new Promise(r=>setImmediate(r));
 assert(nodes.personalInvite.hidden);assert(nodes.send.disabled);
 await nodes.personalCopy.onclick();assert.equal(copied.length,0);
 nodes.agree.checked=true;nodes.agree.onchange();challenge.callback('mock');
 await nodes.form.onsubmit({preventDefault(){}});
 assert.equal(posts.length,1);assert.equal(posts[0].referralCode,'INCOMING22');
 return {nodes,copied,sent};
}
for(const existing of [false,true])test('only the dedicated invite carries a code, existing browser = '+existing,async()=>{
 const {nodes,copied,sent}=await register(main+'?ref=MYLINK2345&private=discard#join',existing);
 assert.equal(nodes.personalInvite.hidden,false);
 assert.equal(nodes.personalURL.value,main+'?lang=vi&ref=MYLINK2345#participation');
 await nodes.personalCopy.onclick();
 assert.equal(copied.shift(),nodes.personalURL.value);
 await nodes.inviteCopy.onclick();assert.equal(copied.shift(),main+'?lang=vi#participation');
 nodes.answer.value='a cup of tea';nodes.answer.oninput();
 await nodes.caption.onclick();assert.doesNotMatch(copied.shift(),/ref=|private|MYLINK2345|INCOMING22/);
 await nodes.shareBtn.onclick();assert.equal(sent[0].url,main+'?utm_source=share&lang=vi#share');
 nodes.lang.onclick();assert.equal(nodes.personalURL.value,main+'?ref=MYLINK2345#participation');
 await nodes.inviteCopy.onclick();assert.equal(copied.shift(),main+'#participation');
});
test('invalid or conflicting invitation links leave the public option available',async()=>{
 for(const bad of ['https://example.org/?ref=MYLINK2345',main+'?ref=MYLINK2345&ref=OTHER12345',main+'?ref=OTHER12345',main+'?ref=short',main+'other?ref=MYLINK2345']){
  const {nodes,copied}=await register(bad);
  assert(nodes.personalInvite.hidden);assert.equal(nodes.personalURL.value,'');
  await nodes.personalCopy.onclick();assert.equal(copied.length,0);
  await nodes.inviteCopy.onclick();assert.equal(copied.shift(),main+'?lang=vi#participation');
 }
});
