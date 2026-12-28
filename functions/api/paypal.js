// Sandbox only. Never use the shared SDK demo or this route for real money.
import {isSameOrigin,jsonResponse,readCookie} from '../_lib/security.js';
const HOST='postcards.the-1-dollar-global-experiment.pages.dev';
const BASE='https://api-m.sandbox.paypal.com';
const COOKIE='__Host-the1-sandbox';
const validID=x=>typeof x==='string'&&/^[A-Z0-9]{10,32}$/.test(x);
const validCents=n=>Number.isSafeInteger(n)&&n>=1&&n<=99999999;
const dollars=n=>Math.floor(n/100)+'.'+String(n%100).padStart(2,'0');
const money=(x,n)=>x?.currency_code==='USD'&&x.value===dollars(n);
const fail=(code,status=400)=>jsonResponse({ok:false,code},status);
const encoder=new TextEncoder();
async function key(env){
 return crypto.subtle.importKey('raw',encoder.encode(env.PAYPAL_SANDBOX_SESSION_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
async function session(id,cents,env){
 const msg=id+'.'+cents+'.'+(Date.now()+15*60*1000);
 const sig=await crypto.subtle.sign('HMAC',await key(env),encoder.encode(msg));
 return COOKIE+'='+msg+'.'+btoa(String.fromCharCode(...new Uint8Array(sig)))+'; Path=/; Max-Age=900; HttpOnly; Secure; SameSite=Strict';
}
async function matches(request,id,cents,env){
 const parts=(readCookie(request,COOKIE)||'').split('.');
 if(parts.length!==4||parts[0]!==id||parts[1]!==String(cents)||!/^\d{13}$/.test(parts[2])||Number(parts[2])<=Date.now())return false;
 try{
  const sig=Uint8Array.from(atob(parts[3]),c=>c.charCodeAt(0));
  return await crypto.subtle.verify('HMAC',await key(env),sig,encoder.encode(parts.slice(0,3).join('.')));
 }catch{return false}
}
async function call(path,headers,body){
 const response=await fetch(BASE+path,{headers,body,method:body===undefined?'GET':'POST',signal:AbortSignal.timeout(12000),redirect:'error'});
 if(!response.ok)throw Error('sandbox_error');
 return response.json();
}
function completed(order,id,cents){
 const unit=order?.purchase_units?.[0],captures=unit?.payments?.captures;
 return order?.id===id&&order.status==='COMPLETED'&&order.purchase_units?.length===1&&captures?.length===1&&captures[0].status==='COMPLETED'&&!!captures[0].id&&money(captures[0].amount,cents);
}
export async function onRequest({request,env}){
 const url=new URL(request.url);
 if(url.origin!=='https://'+HOST)return fail('not_available',404);
 const {PAYPAL_SANDBOX_CLIENT_ID:client,PAYPAL_SANDBOX_SECRET:secret,PAYPAL_SANDBOX_SESSION_KEY:signing}=env;
 const configured=Boolean(client&&secret&&signing?.length>=32);
 if((client||secret||signing)&&!configured)return fail('incomplete_configuration',503);
 if(request.method==='GET')return jsonResponse({ok:true,mode:configured?'merchant-sandbox':'shared-sandbox',client:configured?client:'sb'});
 if(request.method!=='POST')return fail('method',405);
 if(!isSameOrigin(request))return fail('origin',403);
 if(!configured)return fail('unconfigured',503);
 if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return fail('content_type',415);
 if(Number(request.headers.get('content-length'))>512)return fail('size',413);
 let data;
 try{const raw=await request.text();if(raw.length>512)return fail('size',413);data=JSON.parse(raw)}catch{return fail('invalid_json')}
 const create=data?.action==='create',id=data?.id,cents=data?.cents;
 if(!validCents(cents))return fail('amount');
 if(!create&&data?.action!=='capture')return fail('action');
 if(Object.keys(data).length!==(create?2:3))return fail('fields');
 if(!create&&(!validID(id)||!await matches(request,id,cents,env)))return fail('session',403);
 try{
  const {access_token}=await call('/v1/oauth2/token',{'Authorization':'Basic '+btoa(client+':'+secret),'Content-Type':'application/x-www-form-urlencoded'},'grant_type=client_credentials');
  if(!access_token)return fail('unavailable',502);
  const headers={'Authorization':'Bearer '+access_token,'Content-Type':'application/json','Prefer':'return=representation'};
  const path='/v2/checkout/orders';
  if(create){
   const detail={intent:'CAPTURE',purchase_units:[{description:'THE $1 GLOBAL EXPERIMENT - sandbox only',amount:{currency_code:'USD',value:dollars(cents)}}],payment_source:{paypal:{experience_context:{shipping_preference:'NO_SHIPPING',user_action:'PAY_NOW'}}}};
   const order=await call(path,{...headers,'PayPal-Request-Id':crypto.randomUUID()},JSON.stringify(detail));
   if(!validID(order.id)||!['CREATED','PAYER_ACTION_REQUIRED'].includes(order.status))return fail('unavailable',502);
   return jsonResponse({ok:true,id:order.id},201,{'Set-Cookie':await session(order.id,cents,env)});
  }
  const current=await call(path+'/'+id,headers);
  if(current.id!==id||current.intent!=='CAPTURE'||current.purchase_units?.length!==1||!money(current.purchase_units[0].amount,cents))return fail('order_mismatch',409);
  if(!['APPROVED','COMPLETED'].includes(current.status))return fail('not_approved',409);
  const result=current.status==='COMPLETED'?current:await call(path+'/'+id+'/capture',{...headers,'PayPal-Request-Id':'the1-'+id},'{}');
  if(!completed(result,id,cents))return fail('not_confirmed',409);
  return jsonResponse({ok:true,sandbox:true,completed:true,id,cents},200,{'Set-Cookie':COOKIE+'=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict'});
 }catch{return fail('unavailable',502)}
}
