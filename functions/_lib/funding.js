// The reviewed record is shipped with the deployment. Never build it from a
// request, a referral, a payment callback, a general donation page or a draft.
// Replace null only with a confirmed public campaign descriptor. No secrets.
export const approvedCampaign = null;
export const production = 'https://the-1-dollar-global-experiment.pages.dev';

const fields = ['purpose','budget','fees','minimum','surplus','refunds','reporting','contact'];
const validText = s => typeof s === 'string' && s.trim() === s &&
  s.length > 0 && s.length <= 700 && !/[<>\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(s);
const stringID = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(s);
function disclosure(copy) {
  if (!copy || fields.some(k => !validText(copy[k]))) return null;
  return Object.fromEntries(fields.map(k => [k, copy[k]]));
}
// An enabled record requires a public campaign page on the reviewed host.
// The server only ever redirects to the exact reviewed URL. No pasted bank details.
export function verifiedRoute(record, now = Date.now()) {
  if (record?.approved !== true || !stringID(record.revision) ||
      !validText(record.recipient) || !validText(record.url) ||
      !validText(record.host) || !/^[A-Z]{3}$/.test(record.currency ?? '') ||
      typeof record.currency !== 'string' || !Number.isSafeInteger(record.expires) ||
      record.expires <= now || !Number.isSafeInteger(record.starts) || record.starts > now)
    return null;
  let target;
  try { target = new URL(record.url); } catch { return null; }
  if (target.protocol !== 'https:' || target.href !== record.url ||
      target.hostname !== record.host || target.username || target.password ||
      target.hash || target.port || target.origin === production ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(record.host) ||
      target.pathname === '/' || /(?:^|\/)(?:get-in-touch|contact|contact-us)\/?$/i.test(target.pathname))
    return null;
  const en = disclosure(record.en), vi = disclosure(record.vi);
  if (!en || !vi) return null;
  const {revision, recipient, host, currency} = record;
  return {destination: target.href, summary: {mode:'direct',revision,recipient,host,currency,en,vi}};
}
