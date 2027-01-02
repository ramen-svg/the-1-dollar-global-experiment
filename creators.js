// Local-only creator tools. The caption includes the public campaign URL, never the incoming query.
(() => {
  'use strict';
  const by = id => document.getElementById(id);
  const fields = ['dish','city','price'].map(by);
  const labels = Array.from(document.querySelectorAll('[data-vi]'));
  for(const el of labels) el.dataset.en = el.textContent;
  const main = 'https://the-1-dollar-global-experiment.pages.dev';
  const origin = location.origin === main ? main : 'https://postcards.the-1-dollar-global-experiment.pages.dev';
  let vi = new URLSearchParams(location.search).get('lang') === 'vi';
  const tr = (en,vn) => vi ? vn : en;
  const clean = el => el.value.normalize('NFC').replace(/[<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,' ').replace(/\s+/gu,' ').trim();
  const localPrice = text => /\p{N}/u.test(text) && /[\p{Sc}\p{L}]/u.test(text);
  const times = [0,4,10,15];
  const stamp = t => '00:00:'+String(t).padStart(2,'0')+',000';
  let cues, elapsed = 0, started = 0, timer = null, example = false;
  function show(){
    const i = elapsed < 4000 ? 0 : elapsed < 10000 ? 1 : 2;
    const image=by('previewImage');
    if(image.dataset.scene!==String(i)){
      image.dataset.scene=String(i);
      image.src=['/field-notes.webp','/first-meals.webp','/album-path.webp'][i];
      image.style.objectPosition=['left center','right center','center'][i];
    }
    by('scene').textContent = '0'+(i+1)+' / 03';
    by('cue').textContent = cues[i];
    by('bar').style.width = (elapsed / 150)+'%';
    by('clock').textContent = String(Math.floor(elapsed/1000)).padStart(2,'0')+' / 15 s';
    by('playLabel').textContent = timer !== null ? tr('Pause','Tạm dừng') : elapsed === 15000 ? tr('Replay','Phát lại') : elapsed ? tr('Resume','Tiếp tục') : tr('Play','Xem thử');
    by('playIcon').textContent = timer === null ? '▶' : 'Ⅱ';
  }
  function pause(){
    if(timer !== null) clearInterval(timer);
    timer = null;
  }
  by('play').onclick = () => {
    if(timer !== null){pause();show();return}
    by('shortFilm').pause?.();
    if(elapsed === 15000) elapsed=0;
    started = performance.now()-elapsed;
    timer = setInterval(()=>{
      elapsed = Math.min(15000,performance.now()-started);
      if(elapsed===15000)pause();
      show();
    },100);
    show();
  };
  function refresh(){
    pause();
    const [dish,city,price] = fields.map(clean);
    const ready = dish && city && price && localPrice(price);
    cues = [
      tr('What does a dollar buy here?', 'Một đô la ở đây mua được gì?'),
      ready ? dish+' · '+price+'\n'+city : tr('Show the dish, price and city.', 'Tên món, giá và thành phố.'),
      tr('Your turn. What would you get?','Tới lượt bạn. Bạn chọn món gì?')
    ];
    const link = origin+'/?'+(vi?'lang=vi&':'')+'utm_source=share#share';
    const caption = tr(
      'What can you eat for a dollar where you live?\n\nThe $1 Global Experiment is working towards 100 meals in Vietnam. Share a food story. Donations are closed.',
      'Một đô la ở chỗ bạn mua được gì?\n\nThe $1 Global Experiment hướng tới 100 bữa ăn tại Việt Nam. Mời bạn kể chuyện món ăn. Dự án chưa nhận tiền.'
    );
    by('caption').value = (ready ? dish+' · '+city+' · '+price+'\n' : '')+caption+'\n'+link;
    by('sample').textContent = example || fields.some(el=>el.value) ? tr('Clear','Xóa nội dung') : tr('Try example','Dùng ví dụ');
    by('status').textContent = example ? tr('Example only. Check the local price before sharing.','Ví dụ minh họa. Hãy kiểm tra giá thực tế trước khi chia sẻ.') : '';
    elapsed = 0;
    show();
  }
  by('shortFilm').onplay=()=>{pause();show()};
  function language(){
    const lang = vi?'vi':'en';
    const film=by('shortFilm');
    const file='/one-plate-'+lang;
    if(film.dataset.lang!==lang){
      film.pause?.();
      film.dataset.lang=lang;
      film.poster=file+'.jpg';
      film.src=file+'.mp4';
      by('shortDownload').href='/films'+file+'.mp4';
    }
    document.documentElement.lang = lang;
    document.title = tr('One dollar, ten stories','Một đô la, mười câu chuyện')+' · The $1 Global Experiment';
    for(const el of labels)el.textContent = el.dataset[lang];
    by('language').lang = vi?'en':'vi';
    by('language').textContent = tr('Tiếng Việt','English');
    const root = vi?'/?lang=vi':'/';
    by('home').href=root;
    by('plan').href=root+'#plan';
    by('card').href=root+'#share';
    refresh();
  }
  function valid(){
    const invalid = fields.find(el => !clean(el) || (el.id==='price'&&!localPrice(clean(el))));
    if(!invalid)return true;
    by('status').textContent = tr('Add the dish, city and a price in numbers with its currency.','Điền tên món, thành phố và giá bằng số kèm đơn vị tiền.');
    invalid.focus();
    return false;
  }
  for(const el of fields) el.oninput = ()=>{example=false;refresh()};
  by('language').onclick=()=>{
    vi=!vi;
    language();
    if(location.protocol==='https:'||location.protocol==='http:')history.replaceState(null,'',location.pathname+(vi?'?lang=vi':'')+location.hash);
  };
  by('sample').onclick=()=>{
    example=!fields.some(el=>el.value);
    const sample=['Bánh mì','Hội An','25.000 ₫'];
    fields.forEach((el,i)=>el.value=example?sample[i]:'');
    refresh();
  };
  by('copy').onclick=async()=>{
    if(!valid())return;
    const caption=by('caption');
    try{
      await navigator.clipboard.writeText(caption.value);
      by('status').textContent=tr('Copied. Review your caption before posting.','Đã chép. Bạn nhớ đọc lại trước khi đăng nhé.');
    }catch{
      caption.focus();caption.select();
      by('status').textContent=tr('Copy the selected caption manually.','Hãy chép phần đã chọn trong ô bài đăng.');
    }
  };
  by('save').onclick=()=>{
    if(!valid())return;
    const data=cues.map((cue,i)=>[String(i+1),stamp(times[i])+' --> '+stamp(times[i+1]),cue].join('\n')).join('\n\n')+'\n';
    const file = new Blob([data.replace(/\n/g,'\r\n')],{type:'application/x-subrip;charset=utf-8'});
    const a = document.createElement('a');
    a.href=URL.createObjectURL(file);
    a.download='one-dollar-15s-'+(vi?'vi':'en')+'.srt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    by('status').textContent=tr('Subtitles ready. Use the .srt file in your editor.','Phụ đề đã sẵn sàng. Bạn có thể dùng tệp .srt trong trình dựng phim.');
  };
  language();
  for(const id of ['sample','edit','play','language'])by(id).hidden=false;
})();
