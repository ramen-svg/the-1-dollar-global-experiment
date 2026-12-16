import { jsonResponse } from "../_lib/security.js";

export function onRequestGet({ env }) {
  const ready = Boolean(
    env.DB &&
    env.TURNSTILE_SITE_KEY &&
    env.TURNSTILE_SECRET_KEY &&
    env.PARTICIPANT_COOKIE_SECRET,
  );

  return jsonResponse({
    registrationEnabled: ready,
    turnstileSiteKey: ready ? env.TURNSTILE_SITE_KEY : null,
  }, 200, { "Cache-Control": "no-store" });
}
