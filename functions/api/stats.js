import { jsonResponse } from "../_lib/security.js";

export async function onRequestGet({ env }) {
  if (!env.DB) {
    return jsonResponse({ ok: false, code: "database_not_configured" }, 503);
  }

  try {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN referred_by IS NOT NULL THEN 1 ELSE 0 END) AS referred FROM participants",
    ).first();

    const total = Number(row?.total || 0);
    const referred = Number(row?.referred || 0);

    return jsonResponse({
      ok: true,
      registeredBrowsers: total,
      referredRegistrations: referred,
      reachGoal: 1_000_000,
      methodology: "One registration per browser cookie. This is not a verified count of unique people.",
    }, 200, { "Cache-Control": "public, max-age=30, s-maxage=30" });
  } catch {
    return jsonResponse({ ok: false, code: "stats_unavailable" }, 503);
  }
}
