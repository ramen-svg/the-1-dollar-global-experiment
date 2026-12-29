// The SDK owns payment details. Browser callbacks never authorize a credit or increment totals.
(()=>{
 'use strict';
 const by=id=>document.getElementById(id);
 const copy=Array.from(document.querySelectorAll('[data-vi]'));
 copy.forEach(el=>el.dataset.en=el.innerHTML);
 const preview=location.origin==='https://postcards.the-1-dollar-global-experiment.pages.dev';
 const production=location.origin==='https://the-1-dollar-global-experiment.pages.dev';
 const fields=['recipient','use','fees','surplus','refunds','reporting','contact'];
 const idOK=id=>typeof id==='string'&&/^[A-Z0-9]{13}$/.test(id);
 let vi=new URLSearchParams(location.search).get('lang')==='vi', mode='loading',cfg={},step='idle';
 const txt=(en,v)=>vi?v:en;
 const status={
  idle:['',''],
  loading:['Opening PayPal…','Đang tải PayPal…'],
  error:['PayPal did not load. Refresh this page to retry.','Không tải được PayPal. Hãy tải lại trang để thử lại.'],
  ready:['Choose an amount in the PayPal window.','Bạn tự chọn số tiền trong cửa sổ PayPal.'],
  review:['Check your PayPal activity before trying again. This page does not confirm receipt.','Hãy kiểm tra lịch sử PayPal trước khi thử lại. Trang này không xác nhận đã nhận tiền.'],
  demo:['Sandbox returned a response. Check the test account for its status. No real payment was made.','Sandbox đã phản hồi. Kiểm tra trạng thái trong tài khoản thử. Không chuyển tiền thật.']
 };
 function testID(){return by('testID').value.trim().toUpperCase()}
 function active(){return mode==='sandbox'||mode==='production'}
 function redraw(){
  const key=vi?'vi':'en';
  copy.forEach(el=>el.innerHTML=el.dataset[key]);
  document.documentElement.lang=key;by('lang').textContent=vi?'English':'Tiếng Việt';
  const root=vi?'/?lang=vi':'/';
  by('brand').href=root;by('back').href=root+'#plan';by('policy').href=root+'#dataPolicy';
  by('alt').href=root+'#forward';
  const sandbox=mode==='sandbox',live=mode==='production';
  by('demo').hidden=!sandbox;
  by('terms').hidden=!live;
  by('check').hidden=!active();
  by('inputRow').hidden=!sandbox||!!cfg.button;
  by('connect').hidden=step!=='idle';
  by('testID').disabled=step!=='idle';
  by('connect').disabled=!active()||step!=='idle'||!idOK(cfg.button||(sandbox&&testID()));
  by('connect').textContent=sandbox?txt('Load Sandbox button','Tải nút thử nghiệm'):txt('Continue to PayPal','Tiếp tục với PayPal');
  by('pay').hidden=step!=='ready'&&step!=='loading';
  by('state').textContent=txt(...status[step]);
  by('label').textContent=sandbox?'PayPal Donate  /  Sandbox':'PayPal Donate';
  if(sandbox){
   by('title').textContent=txt('Test a donation','Thử đóng góp');
   by('notice').textContent=txt('Test funds only. No real payments. Use a Sandbox buyer account.','Chỉ dùng tài khoản thử Sandbox. Không nhận tiền thật.');
   by('alt').href='/checkout'+(vi?'?lang=vi':'');
   by('alt').textContent=txt('Try a test amount without a button ID →','Thử chọn số tiền khi chưa có mã nút →');
  }else if(live){
   for(const f of fields)by(f).textContent=cfg.details[key][f];
   by('title').textContent=txt('One-time contribution','Đóng góp một lần');
   by('notice').textContent=txt('You are using real funds. PayPal recipient — ','Thanh toán bằng tiền thật. Tên đơn vị nhận trên PayPal — ')+cfg.details[key].recipient;
  }else if(mode!=='loading'){
   by('title').textContent=txt('Contributions closed','Chưa nhận đóng góp');
   by('notice').textContent=txt('Please do not send money. You can introduce a kitchen or share the plan.','Vui lòng không chuyển tiền. Bạn có thể giới thiệu bếp ăn hoặc chia sẻ kế hoạch.');
  }
 }
 by('lang').onclick=()=>{vi=!vi;redraw()};
 by('testID').oninput=()=>{by('testID').value=testID();redraw()};
 function loadSDK(){
  return new Promise((resolve,reject)=>{
   const js=document.createElement('script');
   const timer=setTimeout(()=>reject(Error('timeout')),20000);
   js.src='https://www.paypalobjects.com/donate/sdk/donate-sdk.js';
   js.async=true;
   js.onload=()=>{clearTimeout(timer);resolve()};
   js.onerror=()=>{clearTimeout(timer);reject(Error('sdk'))};
   document.head.appendChild(js);
  });
 }
 by('connect').onclick=async()=>{
  if(!active()||step!=='idle')return;
  const sandbox=mode==='sandbox';
  let id=cfg.button||(sandbox&&testID());
  if(!idOK(id))return;
  step='loading';redraw();
  try{
   if(!sandbox){
    const latest=await config();
    if(JSON.stringify(latest)!==JSON.stringify(cfg)){mode='closed';step='idle';redraw();return}
   }
   await loadSDK();
   await window.PayPal.Donation.Button({
    env:sandbox?'sandbox':'production',hosted_button_id:id,
    image:{src:'https://www.paypalobjects.com/en_US/i/btn/btn_donateCC_LG.gif',alt:txt('Donate via PayPal','Đóng góp qua PayPal'),title:sandbox?'PayPal Sandbox':'PayPal'},
    onComplete:()=>{step=sandbox?'demo':'review';redraw()}
   }).render('#pay');
   if(step==='loading')step='ready';
  }catch{step='error'}
  redraw();
 };
 async function config(){
  const r=await fetch('/api/giving',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(9000)});
  if(!r.ok)throw Error('unavailable');
  return r.json();
 }
 async function start(){
  redraw();
  try{
   const data=await config();
   if(preview&&data.mode==='sandbox'&&(data.button===null||idOK(data.button)))mode='sandbox';
   else if(production&&data.mode==='production'&&idOK(data.button)&&['vi','en'].every(l=>fields.every(f=>typeof data.details?.[l]?.[f]==='string'&&data.details[l][f].trim())))mode='production';
   else mode='closed';
   if(active())cfg=data;
  }catch{mode='closed'}
  redraw();
 }
 start();
})();
