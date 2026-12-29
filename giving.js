// The SDK owns payment details. Browser callbacks never authorize a credit or increment totals.
(()=>{
 'use strict';
 const by=id=>document.getElementById(id);
 // During deployment a cached document can outlive its matching script.
 // Never initialize the provider against a partial or stale checkout.
 if(!by('setup')||!by('probe')||!by('accountType')||!by('quick')){
  by('title').textContent='Please reload this page / Vui lòng tải lại trang';
  by('notice').textContent='No payment started. / Chưa bắt đầu thanh toán.';
  return;
 }
 const copy=Array.from(document.querySelectorAll('[data-vi]'));
 copy.forEach(el=>el.dataset.en=el.innerHTML);
 const preview=location.origin==='https://postcards.the-1-dollar-global-experiment.pages.dev';
 const production=location.origin==='https://the-1-dollar-global-experiment.pages.dev';
 const fields=['recipient','use','fees','surplus','refunds','reporting','contact'];
 const idOK=id=>typeof id==='string'&&/^[A-Z0-9]{13}$/.test(id);
 const payerOK=id=>typeof id==='string'&&/^[2-9A-HJ-NP-Z]{13}$/.test(id);
 const validAccount=c=>(payerOK(c.payerId)&&c.button===undefined)||(idOK(c.button)&&c.payerId===undefined);
 let library=null,probe='idle';
 const checks={
  idle:['',''],
  pending:['Connecting…','Đang kết nối…'],
  connected:['PayPal Donate loaded. No account or transfer has been verified.','Đã tải PayPal Donate. Chưa xác minh tài khoản hay giao dịch.'],
  failed:['Cannot load PayPal Donate. Check the connection and try again.','Chưa tải được PayPal Donate. Hãy kiểm tra mạng và thử lại.']
 };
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
 function manual(){return mode==='sandbox'&&cfg.button===null&&cfg.payerId===undefined}
 function account(){
  if(!manual())return cfg;
  return by('accountType').value==='personal'?{payerId:testID()}:{button:testID()};
 }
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
  by('fallback').hidden=mode!=='loading';
  by('setup').hidden=!active();
  by('advanced').hidden=!manual();
  if(!manual())by('setup').open=active();
  by('check').hidden=!active();
  by('probe').disabled=!sandbox||step!=='idle'||probe==='pending'||probe==='connected';
  by('probeState').textContent=txt(...checks[probe]);
  by('inputRow').hidden=!manual();
  by('accountType').disabled=step!=='idle';
  if(manual()){
   const personal=by('accountType').value==='personal';
   by('idLabel').textContent=personal?txt('Sandbox Payer ID · 13 characters','Payer ID thử nghiệm · 13 ký tự'):txt('Sandbox button ID · 13 characters','Mã nút thử nghiệm · 13 ký tự');
   by('idHint').textContent=personal?txt('Use the Payer ID from the business field of your Sandbox Donate button.','Lấy Payer ID ở trường business trong mã nút Donate thử nghiệm.'):txt('Use the hosted_button_id of a Sandbox button with a donor-chosen amount.','Dùng hosted_button_id của nút thử cho phép tự chọn số tiền.');
   const invalid=!!testID()&&!validAccount(account());
   by('testID').setAttribute('aria-invalid',String(invalid));
   by('idError').textContent=invalid?txt('Check the account type and 13-character test ID.','Kiểm tra lại loại tài khoản và mã thử gồm 13 ký tự.'):'';
  }
  by('connect').hidden=step!=='idle';
  by('testID').disabled=step!=='idle';
  by('connect').disabled=!active()||step!=='idle'||!validAccount(account())||probe==='pending';
  by('connect').textContent=sandbox?txt('Load Sandbox button','Tải nút thử nghiệm'):txt('Continue to PayPal','Tiếp tục với PayPal');
  by('pay').hidden=step!=='ready'&&step!=='loading';
  by('state').textContent=txt(...status[step]);
  by('label').textContent=sandbox?'PayPal Donate  /  Sandbox':'PayPal Donate';
  if(sandbox){
   by('title').textContent=txt('Test a donation','Thử đóng góp');
   by('notice').textContent=txt('Test funds only. No real payments. Use a Sandbox buyer account.','Chỉ dùng tài khoản thử Sandbox. Không nhận tiền thật.');
   by('quick').href='/checkout'+(vi?'?lang=vi':'');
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
 by('testID').oninput=()=>redraw();
 by('accountType').onchange=()=>{by('testID').value='';redraw()};
 function loadSDK(){
  if(library)return library;
  library=new Promise((resolve,reject)=>{
   const js=document.createElement('script');
   const fail=()=>{clearTimeout(timer);js.remove?.();reject(Error('sdk'))};
   const timer=setTimeout(fail,16000);
   js.src='https://www.paypalobjects.com/donate/sdk/donate-sdk.js';
   js.async=true;
   js.onload=()=>{
    if(typeof window.PayPal?.Donation?.Button!=='function')return fail();
    clearTimeout(timer);resolve();
   };
   js.onerror=fail;
   document.head.appendChild(js);
  }).catch(error=>{library=null;throw error});
  return library;
 }
 by('probe').onclick=async()=>{
  if(mode!=='sandbox'||step!=='idle'||probe==='pending'||probe==='connected')return;
  probe='pending';redraw();
  try{await loadSDK();probe='connected'}catch{probe='failed'}
  redraw();
 };
 by('connect').onclick=async()=>{
  if(!active()||step!=='idle')return;
  const sandbox=mode==='sandbox';
  const selected=account();
  if(!validAccount(selected)||probe==='pending')return;
  // Omit amount so the donor sets it. Hosted buttons use the merchant's saved settings.
  const destination=selected.payerId?
   {business:selected.payerId,currency_code:'USD',item_name:'The $1 Global Experiment - First 100 Meals'}:
   {hosted_button_id:selected.button};
  step='loading';redraw();
  try{
   if(!sandbox){
    const latest=await config();
    if(JSON.stringify(latest)!==JSON.stringify(cfg)){mode='closed';step='idle';redraw();return}
   }
   await loadSDK();
   await window.PayPal.Donation.Button({
    env:sandbox?'sandbox':'production',...destination,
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
   if(preview&&data.mode==='sandbox'&&((data.button===null&&data.payerId===undefined)||validAccount(data)))mode='sandbox';
   else if(production&&data.mode==='production'&&validAccount(data)&&data.details?.vi?.recipient===data.details?.en?.recipient&&['vi','en'].every(l=>fields.every(f=>typeof data.details?.[l]?.[f]==='string'&&data.details[l][f].trim())))mode='production';
   else mode='closed';
   if(active())cfg=data;
  }catch{mode='closed'}
  redraw();
 }
 start();
})();
