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

test('every archival photo has a local full frame, bilingual text and a source with a license',()=>{
 const essay=html.split('<section id="stories"')[1].split('</section>')[0];
 const frames=Array.from(essay.matchAll(/<figure>([\s\S]*?)<\/figure>/g), m=>m[1]);
 assert.equal(frames.length,3);
 for(const frame of frames){
   const [,file]=frame.match(/src="\/(album-[a-z-]+\.webp)"/);
   const bytes=readFileSync(new URL('../../'+file,import.meta.url));
   assert.equal(bytes.toString('ascii',8,12),'WEBP');
   assert(!bytes.includes(Buffer.from('EXIF')));
   assert.match(frame,/alt="[^"]+" data-alt-vi="[^"]+"/);
   assert.match(frame,/class="frameAsk" data-v="[^"]+">[^<]+/);
   assert.match(frame,/href="https:\/\/commons\.wikimedia\.org\/wiki\/File:[^"]+"/);
   assert.match(frame,/href="https:\/\/creativecommons\.org\/licenses\/by(-sa)?\/\d\.0\/"/);
 }
 assert.match(essay,/predate the project/);
 assert(!html.includes('The photos are AI illustrations'));
});
test('archive dialog cycles, supports keyboard and touch, and carries the correct source',()=>{
 const story=readFileSync(new URL('../../photos.js',import.meta.url),'utf8');
 const node=()=>({dataset:{},classList:{toggle(){}},addEventListener(k,cb){this[k]=cb},getAttribute(){return '10'},setAttribute(){},replaceChildren(...kids){this.kids=kids},showModal(){this.open=true}});
 const els=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(m=>[m[1],node()]));
 const frames=[0,1,2].map(i=>{
   const b=node(),img={...node(),src:'photo'+i,alt:'alt'+i,dataset:{altVi:'mô tả '+i}};
   return {b,querySelector:s=>s==='button'?b:s==='img'?img:{textContent:s+i},querySelectorAll:()=>[{cloneNode:()=>i}]};
 });
 els.photoStrip.querySelectorAll=()=>frames;
 const hills=[3,4,5,6].map(i=>{
   const b=node(),img={...node(),src:'hill'+i,alt:'photo'+i,dataset:{altVi:'ảnh '+i}};
   return {b,querySelector:s=>s==='button'?b:s==='img'?img:{textContent:s+i},querySelectorAll:()=>[{cloneNode:()=>i}]};
 });
 const document={getElementById:k=>els[k],documentElement:{lang:'vi'},querySelectorAll:s=>s==='#highlands figure'?hills:[]};
 vm.runInNewContext(story,{document,window:node(),matchMedia:()=>({matches:false})});
 frames[0].b.onclick();
 assert(els.album.open);assert.equal(els.albumPhoto.alt,'mô tả 0');
 els.photoPrev.onclick();assert.equal(els.albumPhoto.src,'photo2');
 assert.equal(els.albumBy.kids[0],2);
 els.album.keydown({key:'ArrowRight',preventDefault(){}});
 assert.equal(els.albumCount.textContent,'01 / 03');
 els.albumPhoto.touchstart({touches:[{clientX:130,clientY:1}]});
 els.albumPhoto.touchend({touches:[],changedTouches:[{clientX:20,clientY:3}]});
 assert.equal(els.albumAsk.textContent,'.frameAsk1');
 document.documentElement.lang='en';els.lang.click();
 assert.equal(els.albumPhoto.alt,'alt1');

 els.viewHills.onclick();
 assert.equal(els.albumCount.textContent,'01 / 04');
 assert.equal(els.albumContext.textContent,'A question for you');
 els.album.keydown({key:'End',preventDefault(){}});
 assert.equal(els.albumPhoto.src,'hill6');
 assert.equal(els.albumBy.kids[0],6);
 els.photoNext.onclick();assert.equal(els.albumPhoto.src,'hill3');
 hills[2].b.onclick();assert.equal(els.albumPhoto.src,'hill5');
 els.seeAlbum.onclick();assert.equal(els.albumCount.textContent,'01 / 03');
 assert.equal(els.albumContext.textContent,'A question for the kitchen');
});
test('Sa Pa photo essay includes four licensed complete photographs and local previews without location metadata',()=>{
 const essay=html.split('<section id="highlands"')[1].split('</section>')[0];
 const frames=Array.from(essay.matchAll(/<figure>([\s\S]*?)<\/figure>/g),m=>m[1]);
 assert.equal(frames.length,4);
 for(const frame of frames){
   assert.match(frame,/alt="[^"]+" data-alt-vi="[^"]+"/);
   assert.match(frame,/class="frameNote" data-v="[^"]+">[^<]+/);
   assert.match(frame,/class="frameAsk" data-v="[^"]+">[^<]+/);
   assert(frame.includes('https://commons.wikimedia.org/wiki/File:'));
   assert(frame.includes('https://creativecommons.org/licenses/by-sa/'));
   const files=Array.from(frame.matchAll(/(?:src|srcset)="\/(album-[a-z-]+\.webp)"/g),m=>m[1]);
   assert(files.length>0);
   for (const file of files) {
     const bytes=readFileSync(new URL('../../'+file,import.meta.url));
     assert.equal(bytes.toString('ascii',8,12),'WEBP');
     assert(!bytes.includes(Buffer.from('EXIF')));
     assert(!bytes.includes(Buffer.from('XMP ')));
     if(file.endsWith('-sm.webp'))assert(bytes.length<60000);
   }
 }
});
test('switching postcards keeps both drafts independent and never embeds answers in a link',async()=>{
 const {n,clipboard,calls}=simulate('vi');
 n.answer.value='cà phê';n.answer.oninput();n.memoryLink.onclick();
 assert.equal(n.answer.value,'');n.answer.value='cơm gà';n.answer.oninput();
 assert.match(n.quote.textContent,/Hồi nhỏ, mình mê nhất món cơm gà/);
 await n.caption.onclick();
 const url=new URL(clipboard.at(-1).split(' ').at(-1));
 assert.equal(url.searchParams.get('card'),'memory');
 assert.deepEqual([...url.searchParams.keys()].sort(),['card','lang','utm_source']);
 n.dollarChoice.onclick();assert.equal(n.answer.value,'cà phê');
 n.memoryChoice.onclick();assert.equal(n.answer.value,'cơm gà');
 n.lang.onclick();assert.match(n.quote.textContent,/Growing up, I loved/);
 assert.deepEqual(calls,['/api/stats']);
});

test('cost comparison applies the one-time expense once per scenario and clears stale totals',()=>{
 const {n}=simulate('vi');
 n.qty.value='3'; n.food.value='22 000'; n.pack.value='1200'; n.extras.value='15.000';n.extras.oninput();
 assert.equal(n.priceTen.textContent,'247.000 ₫');assert.equal(n.priceHundred.textContent,'2.335.000 ₫');
 assert.equal(n.total.textContent,'84.600 ₫');assert.equal(n.comparison.hidden,false);
 n.food.value='0';n.food.oninput();assert.equal(n.comparison.hidden,true);
 assert.equal(n.priceTen.textContent,'');assert.equal(n.priceHundred.textContent,'');
 n.baseCosts.onclick();assert.match(n.omitted.textContent,/hộp/);
});
function edition(lang='en',hash='',host='https://postcards.the-1-dollar-global-experiment.pages.dev'){
 const nodes={},clipboard=[],events={};
 for(const [,id] of html.matchAll(/ id="([^"]+)"/g)){
  nodes[id]={value:'',hidden:false,open:false,addEventListener(){},setAttribute(k,v){this[k]=v},querySelectorAll(){return[]},scrollIntoView(){},focus(){},select(){this.selected=true}};
 }
 const document={documentElement:{lang},getElementById:id=>nodes[id]};
 const location=new URL(host+'/?ref=12345678&private=unused'+hash);
 const ctx={document,location,URL,navigator:{clipboard:{writeText:async text=>clipboard.push(text)}},window:{dispatchEvent(){},addEventListener(e,f){events[e]=f}},requestAnimationFrame(){},Event,history:{replaceState(a,b,next){location.hash=next}}};
 vm.runInNewContext(readFileSync(new URL('../../edition.js',import.meta.url),'utf8'),ctx);
 return {n:nodes,clipboard,events,ctx};
}
test('press assets follow format and locale, use a public link and require explicit copy',async()=>{
 const {n,clipboard,ctx}=edition('vi');ctx.prepareEdition('media');
 assert.equal(n.artSave.href,'/press/post-vi.jpg');assert.equal(n.artPreview.height,1350);
 for(const lang of ['en','vi']){
   (lang==='en'?n.artEn:n.artVi).onclick();
   assert.equal(n.kitBrief.href,'/press/kitchen-'+lang+'.pdf');
   assert.equal(n.kitchenPDF.href,'/press/kitchen-vi.pdf');
   assert.equal(readFileSync(new URL('../..'+n.kitBrief.href,import.meta.url)).toString('ascii',0,5),'%PDF-');
   for(const story of [true,false]){
     (story?n.storyArt:n.feed).onclick();
     const expected='/press/'+(story?'story':'post')+'-'+lang+'.jpg';
     assert.equal(n.artSave.href,expected);
     assert.equal(n.artPreview.src,expected);
     assert.equal(n.artPreview.height,story?1920:1350);
     assert(readFileSync(new URL('../..'+expected,import.meta.url)).length>30000);
   }
 }
 assert.equal(clipboard.length,0);await n.socialCopy.onclick();
 assert.match(clipboard[0],/lang=vi&utm_source=share#plan/);
 assert.doesNotMatch(clipboard[0],/12345678|private|unused/);
 ctx.prepareEdition('forward');assert.equal(n.nativeURL.hidden,true);
 await n.copyURL.onclick();assert.equal(clipboard[1],'https://postcards.the-1-dollar-global-experiment.pages.dev/?lang=vi&utm_source=share#plan');
 assert.equal(n.qrSave.href,'/press/code-vi.png');
 ctx.navigator.clipboard=null;await n.copyURL.onclick();assert(n.publicURL.selected);
});
test('linked photo chapters and registration open the correct panel',()=>{
 const {n,events,ctx}=edition('en','#stories');
 assert(n.highlands.hidden);assert(!n.stories.hidden);assert.equal(n.showWork['aria-pressed'],'true');
 n.showHills.onclick();assert(!n.highlands.hidden);assert(n.stories.hidden);assert.equal(ctx.location.hash,'#highlands');
 n.showWork.onclick();assert(!n.stories.hidden);
 ctx.location.hash='#participation';events.hashchange();assert(n.participation.open);
});
test('the public campaign excludes payment testing links and offers a bilingual kit',()=>{
 assert(!html.includes('/checkout'));assert(html.includes('data-open="dataPolicy"'));
 assert(html.includes('data-open="standards"')); assert(html.includes('data-open="media"'));
 for (const file of ['cover.jpg','code-vi.png','code-en.png','mark.svg'])assert(readFileSync(new URL('../../press/'+file,import.meta.url)).length>300);
});
test('registration opens on the configured origin with the right language and no private fields',async()=>{
 const {n,calls}=simulate('vi');
 const link=n.form.children[0];
 const host='https://feature-free-participation-s.the-1-dollar-global-experiment.pages.dev/registration';
 assert.equal(link.href,host+'?lang=vi&ref=12345678');
 assert.equal(link.rel,'noopener noreferrer');assert.equal(link.target,'_blank');
 n.lang.onclick();assert.equal(link.href,host+'?ref=12345678');
 assert.deepEqual(calls,['/api/stats']);
});
test('kitchen prices can be compared without losing an existing planner draft',()=>{
 const {n,calls,clipboard}=simulate('vi');
 n.reply.close=()=>{n.reply.open=false};
 n.qty.value='14';n.food.value='20000';n.extras.value='30000';n.pack.value='0';
 n.rq.value='10';n.rf.value='22.000';n.rp.value='';n.re.value='15000';n.mealName.value='Private';
 n.useEstimate.onclick();assert(n.budget.open);assert.equal(n.priceHundred.textContent,'2.215.000 ₫');
 assert.match(n.omitted.textContent,/hộp/);assert.equal(n.fromKitchen.hidden,false);
 n.undoCosts.onclick();assert.equal(n.qty.value,'14');assert.equal(n.total.textContent,'310.000 ₫');
 n.rf.value='-1';n.useEstimate.onclick();assert(n.useEstimate.disabled);assert.equal(n.qty.value,'14');
 assert.deepEqual(calls,['/api/stats']);assert.deepEqual(clipboard,[]);
});
test('production links, posters and kitchen briefs stay on the main domain in both languages',async()=>{
 const host='https://the-1-dollar-global-experiment.pages.dev';
 for(const lang of ['vi','en']){
  const {n,clipboard,ctx}=edition(lang,'#forward',host);
  const expected=host+'/?'+(lang==='vi'?'lang=vi&':'')+'utm_source=share#plan';
  ctx.prepareEdition('forward');await n.copyURL.onclick();assert.equal(clipboard[0],expected);
  ctx.prepareEdition('media');assert(n.socialText.value.endsWith(expected));
  for(const [id,stem,ext] of [['qrSave','code','png'],['kitBrief','kitchen','pdf'],['kitchenPDF','kitchen','pdf'],['artSave','post','jpg'],['artSave','story','jpg']]){
   if(stem==='story')n.storyArt.onclick();
   const file='/press/live/'+stem+'-'+lang+'.'+ext;
   assert.equal(n[id].href,file);
   assert(readFileSync(new URL('../..'+file,import.meta.url)).length>300);
  }
  assert.equal(n.projectQR.src,n.qrSave.href);assert.equal(n.artPreview.src,n.artSave.href);
 }
 const {n,ctx}=edition('en','#forward',host+'.invalid');
 ctx.prepareEdition('forward');
 assert.equal(n.publicURL.value,'https://postcards.the-1-dollar-global-experiment.pages.dev/?utm_source=share#plan');
});

test('public kitchen links keep language and drop referral and private data',()=>{
 const {n,calls}=simulate('vi');
 for (const [page,next] of [['/support?lang=vi','/support'],['/support','/support?lang=vi']]) {
  for(const id of ['fundingNav','fundingLink'])assert.equal(n[id].href,page);
  for(const id of ['outsideLink','fundingFAQ'])assert.equal(n[id].href,page+'#love-kitchen');
  n.lang.onclick();
  assert.equal(n.outsideLink.href,next+'#love-kitchen');
 }
 assert.deepEqual(calls,['/api/stats']);
});
