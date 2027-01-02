const encoder = new TextEncoder();
const COOKIE_NAME = "the1_participant";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

export function isSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlToBytes(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function hmacSignature(id, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(id));
  return bytesToBase64Url(new Uint8Array(signature));
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function signParticipantCookie(id, secret) {
  const signature = await hmacSignature(id, secret);
  return `${id}.${signature}`;
}

export async function verifyParticipantCookie(value, secret) {
  if (!value || !secret) return null;
  const separator = value.indexOf(".");
  if (separator < 0) return null;

  const id = value.slice(0, separator);
  const suppliedSignature = value.slice(separator + 1);
  if (!UUID_PATTERN.test(id) || !suppliedSignature) return null;

  const expectedSignature = await hmacSignature(id, secret);
  return constantTimeEqual(suppliedSignature, expectedSignature) ? id : null;
}

export function readCookie(request, name = COOKIE_NAME) {
  const cookieHeader = request.headers.get("Cookie") || "";
  for (const item of cookieHeader.split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0) continue;
    if (item.slice(0, separator).trim() === name) {
      return item.slice(separator + 1).trim();
    }
  }
  return null;
}

export function participantCookieHeader(value) {
  return `${COOKIE_NAME}=${value}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`;
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function normalizeSource(value) {
  const allowed = new Set(["direct", "share", "youtube", "instagram", "tiktok", "press", "partner", "other"]);
  return typeof value === "string" && allowed.has(value.toLowerCase()) ? value.toLowerCase() : "other";
}

export function normalizeReferralCode(value) {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{8,12}$/.test(code) ? code : null;
}

export async function verifyTurnstile(token, request, env) {
  if (!env.TURNSTILE_SECRET_KEY || typeof token !== "string" || token.length < 1 || token.length > 2048) {
    return { success: false, reason: "not_configured_or_missing_token" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
      signal: controller.signal,
    });

    if (!response.ok) return { success: false, reason: "siteverify_http_error" };
    const result = await response.json();
    if (!result?.success) return { success: false, reason: "turnstile_rejected" };

    // Cloudflare's documented test credentials return hostname=example.com and omit action.
    if (env.TURNSTILE_TEST_MODE !== "true") {
      const hostname = new URL(request.url).hostname.toLowerCase();
      const allowedHostnames = String(env.TURNSTILE_ALLOWED_HOSTNAMES || hostname)
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);

      if (!result.hostname || !allowedHostnames.includes(String(result.hostname).toLowerCase())) {
        return { success: false, reason: "hostname_mismatch" };
      }
      if (result.action !== "participate") {
        return { success: false, reason: "action_mismatch" };
      }
    }

    return { success: true };
  } catch {
    return { success: false, reason: "siteverify_unavailable" };
  } finally {
    clearTimeout(timeout);
  }
}
