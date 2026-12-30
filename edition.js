// Public materials have stable destinations. Personal codes and drafts are never added.
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const isVi = () => document.documentElement.lang === 'vi';
  const tr = (en,vi) => isVi() ? vi : en;
  const main = 'https://the-1-dollar-global-experiment.pages.dev';
  const live = location.origin===main;
  const campaign = live ? main : 'https://postcards.the-1-dollar-global-experiment.pages.dev';
  const press = live ? '/press/live/' : '/press/';
  const destination = lang => campaign+'/?' +
    (lang === 'vi' ? 'lang=vi&' : '') + 'utm_source=share#plan';
  const pressed = (id, value) => byId(id).setAttribute('aria-pressed', String(value));
  const download = (id,path,file) => {
    byId(id).href=press+path;
    byId(id).download=file;
  };
  let language = isVi() ? 'vi' : 'en';
  let format = 'post';
  const messages = {
    vi:'Bạn biết bếp ăn nào ở Việt Nam có thể nấu thử 10 bữa trưa miễn phí không? The $1 Global Experiment đang tìm bếp đồng hành cho mục tiêu 100 suất cơm. Dự án chưa nhận tiền. Nếu bạn biết một bếp phù hợp, hãy gửi họ kế hoạch này.',
    en:'Do you know a kitchen in Vietnam that could help plan ten free lunches? The $1 Global Experiment is a student-led effort to serve a first hundred meals. We’re looking for a kitchen, and we’re not collecting money. Please pass this plan to someone who could help.'
  };
  function renderKit() {
    const vertical=format==='story';
    const art=byId('artPreview');
    const name=format+'-'+language+'.jpg';
    pressed('storyArt',vertical);pressed('feed',!vertical);
    pressed('artEn',language==='en');pressed('artVi',language==='vi');
    art.src=press+name;
    art.height=vertical ? 1920 : 1350;
    art.alt=language==='vi'?'100 suất cơm đầu tiên. Đang tìm bếp đồng hành, chưa nhận tiền.':'The first 100 meals. Seeking a kitchen partner. Donations are closed.';
    art.lang=language;
    byId('artInfo').textContent='JPG · 1080 × '+art.height+' px';
    byId('artInfo').lang=language;
    download('artSave',name,'one-dollar-'+name);
    download('kitBrief','kitchen-'+language+'.pdf','one-dollar-kitchen-'+language+'.pdf');
    byId('socialText').value=messages[language]+'\n\n'+destination(language);
    byId('socialText').lang=language;
    byId('socialNotice').textContent='';
  }
  function renderPublic() {
    const lang=isVi()?'vi':'en';
    byId('publicURL').value=destination(lang);
    byId('projectQR').src=press+'code-'+lang+'.png';
    download('qrSave','code-'+lang+'.png','one-dollar-qr-'+lang+'.png');
    byId('shareNotice').textContent='';
    byId('nativeURL').hidden=typeof navigator.share!=='function';
  }
  globalThis.prepareEdition=id=>{
    if(id==='media'){
      language=isVi()?'vi':'en';format='post';renderKit();
    } else if(id==='forward') renderPublic();
  };
  for(const [id,value] of [['feed','post'],['storyArt','story'],['artEn','en'],['artVi','vi']]){
    byId(id).onclick=()=>{
      if(value==='en'||value==='vi')language=value;
      else format=value;
      renderKit();
    };
  }
  async function copy(field,notice){
    const box=byId(field);
    try{
      await navigator.clipboard.writeText(box.value);
      byId(notice).textContent=tr('Copied to clipboard.','Đã sao chép.');
    }catch{
      box.focus();box.select();
      byId(notice).textContent=tr('Select Copy to copy the highlighted text.','Chọn Sao chép để lưu phần đã bôi đen.');
    }
  }
  byId('copyURL').onclick=()=>copy('publicURL','shareNotice');
  byId('socialCopy').onclick=()=>copy('socialText','socialNotice');
  byId('nativeURL').onclick=async()=>{
    try{await navigator.share({title:document.title,url:byId('publicURL').value})}
    catch(error){if(error.name!=='AbortError')byId('shareNotice').textContent=tr('Copy the link instead.','Bạn có thể chép liên kết.')}
  };
  // Honour both existing album anchors, including links opened in another tab.
  function selectChapter(work) {
    byId('highlands').hidden=work;byId('stories').hidden=!work;
    pressed('showWork',work);pressed('showHills',!work);
    if(work)window.dispatchEvent(new Event('essayvisible'));
  }
  const swap=work=>{
    selectChapter(work);
    try{history.replaceState(null,'',work?'#stories':'#highlands')}catch{}
  };
  byId('showWork').onclick=()=>swap(true);
  byId('showHills').onclick=()=>swap(false);
  byId('essaySwitch').hidden=false;
  function onAnchor(){
    const chapter=location.hash;
    if(chapter==='#highlands'||chapter==='#stories'){
      selectChapter(chapter==='#stories');
      byId('journal').scrollIntoView({block:'start'});
    }
    if(chapter==='#participation')byId('participation').open=true;
  }
  selectChapter(location.hash==='#stories');
  window.addEventListener('hashchange',onAnchor);
  onAnchor();
  for(const id of ['media','forward'])if(byId(id).open)globalThis.prepareEdition(id);
  const nav=byId('nav');
  const links=Array.from(nav.querySelectorAll('a[href^="#"]'));
  const stops=links.map(link=>[link,byId(link.hash.slice(1))]).filter(pair=>pair[1]);
  let pending=false;
  function updateNav(){
    pending=false;
    const threshold=document.querySelector('header').getBoundingClientRect().height+65;
    let current=null,nearest=-Infinity;
    for(const [link,section] of stops){
      const y=section.getBoundingClientRect().top;
      if(y<=threshold&&y>nearest){current=link;nearest=y}
    }
    links.forEach(item=>{if(item===current)item.setAttribute('aria-current','location');else item.removeAttribute('aria-current')});
    document.querySelector('header').classList.toggle('lift',window.scrollY>12);
  }
  const schedule=()=>{if(!pending){pending=true;requestAnimationFrame(updateNav)}};
  window.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule);
  const refresh=()=>{
    const uiLang=isVi()?'vi':'en';
    download('kitchenPDF','kitchen-'+uiLang+'.pdf','one-dollar-kitchen-'+uiLang+'.pdf');
    nav.setAttribute('aria-label',tr('Main navigation','Điều hướng chính'));
    byId('menu').setAttribute('aria-label',tr('Menu','Trình đơn'));
    schedule();
  };
  byId('lang').addEventListener('click',refresh);
  refresh();
})();
