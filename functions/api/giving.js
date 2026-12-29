// Public display configuration only. No payment credentials, donor details or registration cookies.
import {jsonResponse} from '../_lib/security.js';
const preview='https://postcards.the-1-dollar-global-experiment.pages.dev';
const live='https://the-1-dollar-global-experiment.pages.dev';
const button=x=>typeof x==='string'&&/^[A-Z0-9]{13}$/.test(x);
const payer=x=>typeof x==='string'&&/^[2-9A-HJ-NP-Z]{13}$/.test(x);
// Hosted buttons and personal Payer IDs are different SDK parameters.
// Never substitute an email, a credential or a second recipient.
function recipient(buttonId,payerId){
 if(buttonId&&payerId)return null;
 if(button(buttonId))return {button:buttonId};
 if(payer(payerId))return {payerId};
 return null;
}
const text=x=>typeof x==='string'&&x.trim().length>=2&&x.length<=700&&!/[<>\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(x);
const closed=()=>jsonResponse({mode:'closed'});
const fields=['recipient','use','fees','surplus','refunds','reporting','contact'];
function publicDetails(raw){
 try{
  const c=JSON.parse(raw);
  // Copy only approved public keys. Never return a raw configuration object.
  const out={};
  for(const lang of ['vi','en']){
   out[lang]={};
   for(const k of fields){
    const value=c[lang][k];
    if(!text(value))return null;
    out[lang][k]=value.trim();
   }
  }
  if(out.vi.recipient!==out.en.recipient)return null;
  return out;
 }catch{return null}
}
export function onRequest({request,env}){
 if(request.method!=='GET')return jsonResponse({code:'method'},405,{Allow:'GET'});
 const url=new URL(request.url);
 const testButton=env.PAYPAL_SANDBOX_DONATE_BUTTON_ID;
 const testPayer=env.PAYPAL_SANDBOX_PAYER_ID;
 if(url.origin===preview){
  if(!testButton&&!testPayer)return jsonResponse({mode:'sandbox',button:null});
  const test=recipient(testButton,testPayer);
  return test?jsonResponse({mode:'sandbox',...test}):closed();
 }
 // A branch URL, query string or leftover test key can never opt into live giving.
 if(url.origin!==live||env.GIVING_RELEASE!=='first-100-meals-approved-v1')return closed();
 const account=recipient(env.PAYPAL_LIVE_DONATE_BUTTON_ID,env.PAYPAL_LIVE_PAYER_ID);
 if(!account||[testButton,testPayer].includes(account.payerId||account.button))return closed();
 const details=publicDetails(env.GIVING_PUBLIC_DETAILS);
 return details?jsonResponse({mode:'production',...account,details}):closed();
}
