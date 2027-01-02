import {
  isSameOrigin,
  jsonResponse,
  normalizeReferralCode,
  normalizeSource,
  participantCookieHeader,
  readCookie,
  sha256Hex,
  signParticipantCookie,
  verifyParticipantCookie,
  verifyTurnstile,
} from "../_lib/security.js";

const COOKIE_NAME = "the1_participant";

function makeReferralCode() {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
}

function makeShareUrl(request, referralCode) {
  const pageUrl = new URL("/", request.url);
  pageUrl.searchParams.set("ref", referralCode);
  pageUrl.hash = "join";
  return pageUrl.toString();
}

async function findExistingParticipant(db, browserKeyHash) {
  return db.prepare(
    "SELECT id, referral_code FROM participants WHERE browser_key_hash = ? LIMIT 1",
  ).bind(browserKeyHash).first();
}

export async function onRequestPost({ request, env }) {
  if (!isSameOrigin(request)) {
    return jsonResponse({ ok: false, code: "same_origin_required" }, 403);
  }

  if (!request.headers.get("Content-Type")?.toLowerCase().includes("application/json")) {
    return jsonResponse({ ok: false, code: "json_required" }, 415);
  }

  if (!env.DB || !env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY || !env.PARTICIPANT_COOKIE_SECRET) {
    return jsonResponse({ ok: false, code: "registration_not_configured" }, 503);
  }

  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > 4096) {
    return jsonResponse({ ok: false, code: "request_too_large" }, 413);
  }

  let payload;
  try {
    const rawBody = await request.text();
    if (rawBody.length > 4096) return jsonResponse({ ok: false, code: "request_too_large" }, 413);
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ ok: false, code: "invalid_json" }, 400);
  }

  if (payload?.consent !== true) {
    return jsonResponse({ ok: false, code: "consent_required" }, 400);
  }

  if (typeof payload.website === "string" && payload.website.trim() !== "") {
    return jsonResponse({ ok: false, code: "invalid_submission" }, 400);
  }

  const challenge = await verifyTurnstile(payload.turnstileToken, request, env);
  if (!challenge.success) {
    return jsonResponse({ ok: false, code: "verification_failed" }, 403);
  }

  const cookieSecret = env.PARTICIPANT_COOKIE_SECRET;
  const suppliedCookie = readCookie(request, COOKIE_NAME);
  const existingBrowserId = await verifyParticipantCookie(suppliedCookie, cookieSecret);
  const browserId = existingBrowserId || crypto.randomUUID();
  const browserKeyHash = await sha256Hex(browserId);

  try {
    const existing = await findExistingParticipant(env.DB, browserKeyHash);
    if (existing) {
      const stats = await env.DB.prepare("SELECT COUNT(*) AS total FROM participants").first();
      const response = jsonResponse({
        ok: true,
        alreadyRegistered: true,
        registeredBrowsers: Number(stats?.total || 0),
        referralCode: existing.referral_code,
        shareUrl: makeShareUrl(request, existing.referral_code),
      });
      if (!existingBrowserId) {
        response.headers.append("Set-Cookie", participantCookieHeader(await signParticipantCookie(browserId, cookieSecret)));
      }
      return response;
    }

    let referredBy = normalizeReferralCode(payload.referralCode);
    if (referredBy) {
      const referrer = await env.DB.prepare(
        "SELECT referral_code FROM participants WHERE referral_code = ? LIMIT 1",
      ).bind(referredBy).first();
      if (!referrer) referredBy = null;
    }

    const participantId = crypto.randomUUID();
    const referralCode = makeReferralCode();
    const source = normalizeSource(payload.source);
    const createdAt = new Date().toISOString();

    await env.DB.prepare(
      "INSERT INTO participants (id, browser_key_hash, referral_code, referred_by, source, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(participantId, browserKeyHash, referralCode, referredBy, source, createdAt).run();

    const stats = await env.DB.prepare("SELECT COUNT(*) AS total FROM participants").first();
    const response = jsonResponse({
      ok: true,
      alreadyRegistered: false,
      registeredBrowsers: Number(stats?.total || 0),
      referralCode,
      shareUrl: makeShareUrl(request, referralCode),
    }, 201);

    response.headers.append("Set-Cookie", participantCookieHeader(await signParticipantCookie(browserId, cookieSecret)));
    return response;
  } catch {
    // A duplicate cookie racing with another request is treated as an existing registration.
    try {
      const existing = await findExistingParticipant(env.DB, browserKeyHash);
      if (existing) {
        const stats = await env.DB.prepare("SELECT COUNT(*) AS total FROM participants").first();
        const response = jsonResponse({
          ok: true,
          alreadyRegistered: true,
          registeredBrowsers: Number(stats?.total || 0),
          referralCode: existing.referral_code,
          shareUrl: makeShareUrl(request, existing.referral_code),
        });
        if (!existingBrowserId) {
          response.headers.append("Set-Cookie", participantCookieHeader(await signParticipantCookie(browserId, cookieSecret)));
        }
        return response;
      }
    } catch {
      // Return the generic response below; never expose database internals.
    }
    return jsonResponse({ ok: false, code: "registration_unavailable" }, 503);
  }
}
