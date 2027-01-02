import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../../registration.html',import.meta.url),'utf8');
const code=html.split('<script>')[1].split('</script>')[0];
const host='https://feature-free-participation-s.the-1-dollar-global-experiment.pages.dev/';
const campaign='https://the-1-dollar-global-experiment.pages.dev/';
const flush=()=>new Promise(r=>setImmediate(r));
async function page(mode='ok'){
 const el={},scripts=[],checks=[],posts=[],copies=[],requests=[];
 for(const [,id] of html.matchAll(/ id="([^"]+)"/g)){
   assert(!el[id]);
   el[id]={dataset:{},value:'',setAttribute(k,v){this[k]=v},replaceChildren(){},focus(){},select(){}};
 }
 const document={getElementById:id=>el[id],documentElement:{},querySelectorAll:()=>[],createElement:()=>({remove(){}}),head:{appendChild:s=>scripts.push(s)}};
 const location=new URL((mode==='otherHost'?'https://unconfigured.example/':host)+'registration?lang=vi&ref=ABCDEF1234&utm_source=partner&omit=private');
 const ctx={document,location,URL,URLSearchParams,AbortSignal,navigator:{clipboard:{writeText:async s=>copies.push(s)}},fetch:async (path,init)=>{
   requests.push(path);
   if(mode==='network')throw Error();
   if(path==='/api/config')return Response.json({registrationEnabled:mode!=='closed',turnstileSiteKey:'dummy'});
   assert.equal(path,'/api/participate');
   assert.equal(init.method,'POST');
   posts.push(JSON.parse(init.body));
   if(mode==='denied')return Response.json({code:'verification_failed'},{status:403});
   const link=(mode==='external'?'https://example.com/':host)+'?ref=1234ABCDEF&ignore=yes';
   return Response.json({ok:true,alreadyRegistered:mode==='repeat',shareUrl:link});
 }};
 ctx.window=ctx;vm.runInNewContext(code,ctx);await flush();
 function consent(checked=true){el.agree.checked=checked;el.agree.onchange()}
 function loaded(){ctx.turnstile={render:(_,props)=>{checks.push(props);return 0},remove(){}};scripts.at(-1).onload()}
 const submit=()=>el.form.onsubmit({preventDefault(){}});
 return {el,checks,posts,scripts,requests,copies,consent,loaded,submit};
}
test('no third-party script before consent, revocation invalidates late callbacks',async()=>{
 const p=await page();assert.deepEqual(p.requests,['/api/config']);assert(!p.el.agree.disabled);assert.equal(p.scripts.length,0);assert(p.el.send.disabled);
 assert.equal(p.el.skip.href,campaign+'?lang=vi#forward');p.consent();assert.equal(p.scripts.length,1);
 p.loaded();assert.equal(p.checks[0].language,'vi');p.consent(false);p.checks[0].callback('late');
 await p.submit();assert.equal(p.posts.length,0);assert(p.el.send.disabled);
});
for(const mode of ['closed','network','otherHost'])test('unavailable registration remains disabled on '+mode,async()=>{
 const p=await page(mode);assert(p.el.agree.disabled&&p.el.send.disabled);assert(!p.el.previewLink.hidden);
 assert(!p.scripts.length);assert.equal(p.requests.length,mode==='otherHost'?0:1);
});
for(const mode of ['ok','repeat','denied','external'])test('one submission with sanitized links for '+mode,async()=>{
 const p=await page(mode);p.consent();p.loaded();p.checks[0].callback('valid');assert(!p.el.send.disabled);
 await Promise.all([p.submit(),p.submit()]);assert.deepEqual(p.posts,[{consent:true,turnstileToken:'valid',referralCode:'ABCDEF1234',website:'',source:'partner'}]);
 assert(p.el.send.disabled);
 if(['denied','external'].includes(mode)){assert(p.el.success.hidden);assert.equal(p.el.url.value,'');return}
 assert(!p.el.success.hidden);assert.equal(p.el.url.value,campaign+'?lang=vi&ref=1234ABCDEF#participation');
 assert.equal(p.copies.length,0);p.el.lang.onclick();await p.el.copy.onclick();assert.deepEqual(p.copies,[campaign+'?ref=1234ABCDEF#participation']);
});
test('expiry, domain and rejection do not create registrations or auto retry',async()=>{
 const p=await page();p.consent();p.loaded();
 const first=p.checks[0];first.callback('first');first['expired-callback']();first.callback('late');assert(p.el.send.disabled);assert(!p.el.retry.hidden);
 p.el.retry.onclick();const second=p.checks.at(-1);second['error-callback']('110200');assert(!p.el.previewLink.hidden);assert(p.el.send.disabled);
 p.consent(false);p.consent();p.checks.at(-1)['error-callback']('600010');assert(!p.el.retry.hidden);assert.equal(p.checks.length,3);await p.submit();assert(!p.posts.length);
});
for (const code of ['600010','300030'])test('Turnstile '+code+' requires an explicit retry and a fresh valid result',async()=>{
 const p=await page();p.consent();p.loaded();
 const rejected=p.checks[0];
 assert.equal(rejected.retry,'never');
 rejected['error-callback'](code);
 await flush();
 assert.equal(p.checks.length,1);assert.equal(p.el.retry.hidden,false);assert.equal(p.el.verificationHelp.hidden,false);
 assert.match(p.el.note.textContent,/Xác minh lại/);assert(p.el.note.textContent.includes(code));
 p.el.lang.onclick();assert.match(p.el.note.textContent,/Restart verification/);
 assert.equal(p.checks.length,1);
 rejected.callback('late');await p.submit();assert(p.el.send.disabled);assert.equal(p.posts.length,0);
 p.el.retry.onclick();p.el.retry.onclick();
 assert.equal(p.checks.length,2);assert(p.el.retry.hidden);assert(p.el.verificationHelp.hidden);
 assert(!p.el.note.textContent.includes(code));assert(p.el.send.disabled);
 rejected.callback('obsolete');await p.submit();assert.equal(p.posts.length,0);
 p.checks[1].callback('fresh');assert(!p.el.send.disabled);await p.submit();
 assert.equal(p.posts.length,1);assert.equal(p.posts[0].turnstileToken,'fresh');
});
test('withdrawing consent hides recovery and invalidates the old callback',async()=>{
 const p=await page();p.consent();p.loaded();p.checks[0]['error-callback']('600010');
 p.consent(false);p.el.retry.onclick();p.checks[0].callback('late');await p.submit();
 assert(p.el.send.disabled);assert(p.el.retry.hidden);assert(p.el.verificationHelp.hidden);
 assert.equal(p.checks.length,1);assert.equal(p.posts.length,0);
});
test('a second 600010 points to the official check and stops repeated challenges without sending identifiers',async()=>{
 const p=await page();p.consent();p.loaded();
 p.checks[0]['error-callback']('600010');p.checks[0]['error-callback']('600010');
 assert.equal(p.el.retry.hidden,false);
 p.el.retry.onclick();
 p.checks[1]['error-callback']('600010');await flush();
 assert.equal(p.el.retry.hidden,false);assert.equal(p.el.verificationHelp.hidden,false);
 assert.match(p.el.retry.textContent,/sau khi kiểm tra/);
 assert.match(p.el.note.textContent,/kiểm tra trình duyệt/);
 assert.doesNotMatch(p.el.note.textContent,/ABCDEF1234|private/);
 p.el.lang.onclick();assert.match(p.el.note.textContent,/compatibility/);
 p.checks[1].callback('late');await p.submit();
 assert.equal(p.checks.length,2);assert.equal(p.posts.length,0);assert(p.el.send.disabled);
 assert.deepEqual(p.requests,['/api/config']);
 const link=html.match(/<a id="browserCheck"[^>]*>/)[0];
 assert(link.includes('href="https://debug.challenges.cloudflare.com/"'));
 assert(link.includes('rel="noopener noreferrer"'));
});
