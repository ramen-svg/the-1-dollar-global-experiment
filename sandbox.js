// This page has no live mode, persistent ledger, or access to participant data.
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const fields=Array.from(document.querySelectorAll('[data-vi]'));
fields.forEach(e=>e.dataset.en=e.innerHTML);
let vi=new URLSearchParams(location.search).get('lang')==='vi',state='',mode='',finished=false,order='',pending=false;
const choices=Array.from(document.querySelectorAll('[data-usd]'));
const allowed=location.origin==='https://postcards.the-1-dollar-global-experiment.pages.dev';
let cents=100,amount='1.00',locked=false;
function readAmount(){
 const raw=$('custom').value.trim().replace(',','.');
 if(!/^(?:[0-9]{1,6}(?:[.][0-9]{1,2})?|[.][0-9]{1,2})$/.test(raw))return 0;
 const [a,b='']=raw.split('.');
 return Number(a)*100+Number(b.padEnd(2,'0'));
}
function updateAmount(){
 if(!locked)cents=readAmount();
 amount=Math.floor(cents/100)+'.'+String(cents%100).padStart(2,'0');
 const net=(bps,fixed)=>{
  const left=cents-fixed-Math.floor((cents*bps+5000)/10000);
  return cents&&left>=0?'$'+(left/100).toFixed(2):'—';
 };
 $('netStandard').textContent=net(440,30);$('netMicro').textContent=net(600,5);
 $('total').textContent=cents?'$'+amount:'—';
 $('bad').textContent=cents?'':vi?'Nhập từ 0,01 đến 999999,99 USD, tối đa 2 số thập phân.':'Enter USD 0.01 to 999999.99 with at most two decimals.';
 $('custom').setAttribute('aria-invalid',String(!cents));
 $('start').disabled=!allowed||locked||!cents;
 choices.forEach(b=>b.setAttribute('aria-pressed',String(cents===Number(b.dataset.usd)*100)));
}
choices.forEach(b=>b.onclick=()=>{if(!locked){$('custom').value=b.dataset.usd;updateAmount()}});
$('custom').oninput=updateAmount;
const messages={
 shared:['Shared PayPal demo. No merchant account linked.','Bản thử chung của PayPal. Chưa liên kết tài khoản nhận tiền.'],
 merchant:['Merchant Sandbox configured. Test funds only.','Đã cấu hình Sandbox riêng. Chỉ dùng tiền thử nghiệm.'],
 load:['Connecting to PayPal Sandbox…','Đang kết nối PayPal Sandbox…'],
 ready:['Select PayPal to try the USD {amount} checkout.','Chọn PayPal để thử thanh toán {amount} USD.'],
 started:['Complete the test in the PayPal Sandbox window.','Tiếp tục trong cửa sổ PayPal Sandbox.'],
 cancel:['Test cancelled. No funds moved.','Đã hủy thử nghiệm. Không chuyển tiền.'],
 confirm:['Confirming the test result…','Đang kiểm tra kết quả thử nghiệm…'],
 success:['Sandbox confirmed USD {amount}. No real payment was made.','Sandbox đã xác nhận {amount} USD thử nghiệm. Không có khoản thu thật.'],
 error:['The test was not confirmed. Check the sandbox account or reset the test.','Chưa xác nhận giao dịch thử. Kiểm tra tài khoản Sandbox hoặc đặt lại bản thử.'],
 unavailable:['The test button is unavailable. No payment was made.','Không tải được nút thử nghiệm. Không phát sinh thanh toán.'],
 disabled:['This address does not run checkout tests.','Địa chỉ này không chạy thử nghiệm thanh toán.']
};
function redraw(){
 updateAmount();
 if($('editAmount'))$('editAmount').hidden=state!=='ready'||finished||pending||!!order;
 $('donateTest').href=vi?'/donate-lab?lang=vi':'/donate-lab';
 $('back').href=vi?'/?lang=vi#plan':'/#plan';
 document.documentElement.lang=vi?'vi':'en';$('lang').textContent=vi?'English':'Tiếng Việt';
 fields.forEach(e=>e.innerHTML=e.dataset[vi?'vi':'en']);
 $('state').textContent=state?messages[state][vi?1:0].replace('{amount}',amount):'';
 $('mode').textContent=mode?messages[mode][vi?1:0]:'';
}
function set(next){state=next;redraw()}
function finish(next){
 if(finished)return;finished=true;$('buttons').hidden=true;$('start').hidden=true;$('again').hidden=false;set(next)
}
$('lang').onclick=()=>{vi=!vi;redraw()};
$('again').onclick=()=>location.replace('/checkout'+(vi?'?lang=vi':''));
if($('editAmount'))$('editAmount').onclick=()=>{
 if(state==='ready'&&!finished&&!pending&&!order)$('again').onclick();
};
redraw();
async function api(body){
 const opt={cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(40000)};
 if(body)Object.assign(opt,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const r=await fetch('/api/paypal',opt);
 if(!r.ok)throw Error('sandbox');
 const json=await r.json();
 if(!json.ok)throw Error('sandbox');return json;
}
const valid=id=>typeof id==='string'&&/^[A-Z0-9]{10,32}$/.test(id);
function sdk(client){
 const url=new URL('https://www.paypal.com/sdk/js');
 url.search=new URLSearchParams({'client-id':client,currency:'USD',components:'buttons',intent:'capture',commit:'true','disable-funding':'paylater,credit,card'}).toString();
 return new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  const timer=setTimeout(()=>reject(Error('timeout')),20000);
  script.src=url.href;script.onload=()=>{clearTimeout(timer);resolve()};script.onerror=()=>{clearTimeout(timer);reject(Error('sdk'))};
  document.head.appendChild(script)
 })
}
$('start').onclick=async()=>{
 updateAmount();if($('start').disabled||finished)return;
 locked=true;$('picker').disabled=true;$('custom').value=amount;
 $('start').disabled=true;set('load');
 try{
  const cfg=await api();
  const demo=cfg.mode==='shared-sandbox'&&cfg.client==='sb';
  if(!demo&&(cfg.mode!=='merchant-sandbox'||!cfg.client||cfg.client==='sb'))throw Error('config');
  mode=demo?'shared':'merchant';redraw();await sdk(cfg.client);
  const button=window.paypal.Buttons({
   fundingSource:window.paypal.FUNDING.PAYPAL,
   style:{layout:'vertical',color:'gold',shape:'pill',label:'paypal',height:48},
   async createOrder(data,actions){
    if(finished||pending||order)throw Error('duplicate');
    pending=true;set('started');
    try{
     const id=demo?await actions.order.create({intent:'CAPTURE',purchase_units:[{description:'THE $1 GLOBAL EXPERIMENT - sandbox only',amount:{currency_code:'USD',value:amount}}],application_context:{shipping_preference:'NO_SHIPPING'}}):(await api({action:'create',cents})).id;
     if(finished||!valid(id))throw Error('order');
     order=id;return id
    }catch(err){finish('error');throw err}finally{pending=false}
   },
   async onApprove(data,actions){
    if(finished||pending)return;
    if(!order||data.orderID!==order)return finish('error');
    pending=true;set('confirm');
    try{
     if(demo){
      const d=await actions.order.capture(),captures=d.purchase_units?.[0]?.payments?.captures,c=captures?.[0];
      if(d.id!==order||d.status!=='COMPLETED'||d.purchase_units?.length!==1||captures?.length!==1||!c.id||c.status!=='COMPLETED'||c.amount?.currency_code!=='USD'||c.amount.value!==amount)throw Error('capture')
     }else{
      const result=await api({action:'capture',id:order,cents});
      if(result.cents!==cents||result.id!==order||result.sandbox!==true||result.completed!==true)throw Error('capture')
     }
     finish('success')
    }catch{finish('error')}finally{pending=false}
   },
   onCancel:()=>{if(state!=='confirm')finish('cancel')},onError:()=>{if(state!=='confirm')finish('error')}
  });
  if(!button.isEligible())throw Error('unavailable');
  $('buttons').hidden=false;$('start').hidden=true;
  await button.render('#buttons');if(!finished&&state==='load')set('ready');
 }catch{finish('unavailable')}
};
if(!allowed){
 $('start').disabled=true;set('disabled')
}
})();
