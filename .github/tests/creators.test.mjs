import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source = path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
const page=source('creators.html'), code=source('creators.js');
const preview='https://postcards.the-1-dollar-global-experiment.pages.dev';
const main='https://the-1-dollar-global-experiment.pages.dev';
function screen(origin=preview,lang='vi',deny=false){
 const nodes={},copied=[],downloads=[],location=new URL(origin+'/creators?lang='+lang+'&ref=0123456789&token=private');
 let now=0,fn;
 for(const [,id] of page.matchAll(/ id="([^"]+)"/g)){
  assert(!nodes[id]);
  nodes[id]={id,value:'',style:{},dataset:{},focus(){this.focused=true},select(){this.selected=true}};
 }
 const document={documentElement:{},getElementById:id=>nodes[id],querySelectorAll:()=>[],
  createElement:()=>({click(){downloads.push([this.download,this.href])},remove(){}}),body:{appendChild(){}}};
 vm.runInNewContext(code,{document,location,URLSearchParams,Blob,
  history:{replaceState(_,__,to){location.href=new URL(to,location).href}},
  URL:{createObjectURL:b=>b,revokeObjectURL(){}},navigator:{clipboard:{async writeText(s){if(deny)throw Error();copied.push(s)}}},
  performance:{now:()=>now},setInterval(f){fn=f;return 1},clearInterval(){fn=null},setTimeout(){}});
 return {n:nodes,location,downloads,copied,advance(ms){now+=ms;fn?.()}};
}
test('the public creator kit has no payment link, outgoing submissions or third-party scripts',()=>{
 assert.match(source('index.html'),/id="studioBrief" href="\/creators"/);
 assert.match(page,/Donations are closed/);
 assert.doesNotMatch(page+code,/paypal|mailto:|<form|localStorage|sendBeacon|fetch\(|<script src="https?:/i);
});
test('creator exports are local, explicit and use a fixed campaign address for both languages',async()=>{
 for(const host of [main,preview,'https://untrusted.invalid']){
  const {n,location,downloads,copied}=screen(host);
  assert.equal(n.plan.href,'/?lang=vi#plan');
  n.sample.onclick();
  assert.equal(downloads.length+copied.length,0);
  await n.copy.onclick();
  const base=host===main?main:preview;
  assert(copied[0].endsWith(base+'/?lang=vi&utm_source=share#share'));
  n.language.onclick();assert.equal(n.city.value,'Hội An');
  assert.equal(location.search,'');
  await n.copy.onclick();
  assert(copied[1].endsWith(base+'/?utm_source=share#share'));
  assert.doesNotMatch(copied.join(''),/ref=|private|0123456789/);
 }
});
test('subtitles are UTF-8 with three sequential cues spanning exactly 15 seconds',async()=>{
 for(const lang of ['vi','en']){
  const {n,downloads}=screen(preview,lang);n.sample.onclick();n.save.onclick();
  const [[file,blob]]=downloads;
  assert.equal(file,'one-dollar-15s-'+lang+'.srt');
  const text=await blob.text();
  assert.equal(text.split('-->').length,4);
  assert.match(text,/Bánh mì · 25.000 ₫\r\nHội An/);
  assert.match(text,/00:00:00,000 --> 00:00:04,000/);
  assert.match(text,/00:00:04,000 --> 00:00:10,000/);
  assert.match(text,/00:00:10,000 --> 00:00:15,000/);
  assert.doesNotMatch(text,/https|0123456789/);
 }
});
test('timed preview can pause, resume and restart, editing resets playback',()=>{
 const {n,advance}=screen();n.sample.onclick();n.play.onclick();
 advance(4100);assert.match(n.cue.textContent,/Hội An/);n.play.onclick();
 advance(10000);assert.equal(n.scene.textContent,'02 / 03');
 n.play.onclick();advance(6000);assert.equal(n.scene.textContent,'03 / 03');
 advance(5200);assert.equal(n.playLabel.textContent,'Phát lại');n.play.onclick();
 assert.equal(n.scene.textContent,'01 / 03');n.dish.oninput();advance(11000);
 assert.equal(n.scene.textContent,'01 / 03');
});
test('missing price, currency or dish blocks downloads, pasted text cannot add SRT cues',async()=>{
 const {n,downloads,copied}=screen();n.save.onclick();assert(n.dish.focused);
 n.sample.onclick();n.price.value='123';n.price.oninput();await n.copy.onclick();n.save.onclick();
 assert.equal(downloads.length+copied.length,0);assert(n.price.focused);
 n.price.value='5 EUR';n.dish.value='<i>Phở</i>\n\n1\n00 --> 12';n.dish.oninput();n.save.onclick();
 const srt=await downloads[0][1].text();assert.equal(srt.split('-->').length,4);assert(!srt.includes('<i>'));
 n.sample.onclick();assert.equal(n.dish.value,'');assert.doesNotMatch(n.caption.value,/Phở/);
});
test('a blocked clipboard selects the caption for manual copy',async()=>{
 const {n,copied}=screen(preview,'en',true);n.sample.onclick();await n.copy.onclick();
 assert(n.caption.selected&&n.caption.focused);assert.equal(copied.length,0);
});
test('campaign movie, artwork and download change language together without autoplay',()=>{
 const {n,location}=screen();
 for(const lang of ['vi','en','vi']){
  assert.equal(n.shortFilm.src,'/one-plate-'+lang+'.mp4');
  assert.equal(n.shortDownload.href,'/films'+n.shortFilm.src);
  assert(readFileSync(new URL('../..'+n.shortDownload.href,import.meta.url)).length>1000000);
  assert.equal(n.shortFilm.poster,'/one-plate-'+lang+'.jpg');
  assert.equal(readFileSync(new URL('../../'+n.shortFilm.src.slice(1),import.meta.url)).toString('ascii',4,8),'ftyp');
  location.hash='#screen';
  n.language.onclick();
  assert.equal(location.hash,'#screen');
 }
 for(const html of [page,source('index.html')]){
  assert.match(html,/<video [^>]*controls playsinline preload="none"[^>]*one-plate-en.mp4/);
  assert.doesNotMatch(html,/<video [^>]*autoplay/);
  assert.match(html,/who would you cook an extra plate for/i);
  assert.match(html,/Dự án chưa nhận tiền/);
 }
});
test('editor uses three images and pauses while watching the campaign movie',()=>{
 const {n,advance}=screen();
 let pauses=0;
 n.shortFilm.pause=()=>{pauses++};
 n.play.onclick();assert.equal(pauses,1);
 const img=n.previewImage;
 assert.equal(img.src,'/field-notes.webp');
 advance(4050);assert.equal(img.src,'/first-meals.webp');
 n.shortFilm.onplay();advance(6200);assert.equal(img.src,'/first-meals.webp');
 n.play.onclick();advance(6250);assert.equal(img.src,'/album-path.webp');
});
