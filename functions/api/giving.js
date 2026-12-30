// Public display configuration only. No payment credentials, donor details or registration cookies.
import {jsonResponse} from '../_lib/security.js';
const preview='https://postcards.the-1-dollar-global-experiment.pages.dev';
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
const closed=()=>jsonResponse({mode:'closed'});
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
 // This deployment has no live recipient. Old release variables must have no effect.
 return closed();
}
