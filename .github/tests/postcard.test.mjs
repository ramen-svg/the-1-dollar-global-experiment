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
