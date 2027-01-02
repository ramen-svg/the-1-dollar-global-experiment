import { jsonResponse } from '../_lib/security.js';
import { approvedCampaign, production, verifiedRoute } from '../_lib/funding.js';

// Return only public disclosures. Never collect amounts, contact details or a receipt.
export function handleSupport(request, record, disabled=false) {
  if(request.method !== 'GET') return jsonResponse({code:'method'},405,{Allow:'GET'});
  const url = new URL(request.url);
  const active = !disabled && url.origin === production && verifiedRoute(record);
  if(!url.search) return jsonResponse(active ? active.summary : {mode:'closed'});
  // Check the current release again at handoff, even for a previously opened page.
  const vi = url.searchParams.get('lang') === 'vi';
  const query = active && '?go='+active.summary.revision+(vi?'&lang=vi':'');
  const destination = active && url.search === query ? active.destination :
    '/support'+(vi?'?lang=vi':'');
  return new Response(null,{status:303,headers:{
    'Location':destination,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'X-Robots-Tag':'noindex, nofollow'
  }});
}
export function onRequest({request,env}) {
  return handleSupport(request, approvedCampaign, !!env?.PAUSE_DIRECT_SUPPORT);
}
