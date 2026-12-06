import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./outreach_app.mjs";

const sampleRecord = {
  full_name: "Test Prospect",
  organization: "Example Organization",
  country: "Example Country",
  professional_role: "Researcher",
  public_profile_url: "https://example.test/profile",
  official_contact_channel: "prospect@example.test",
  source_url: "https://example.test/publication",
  research_date: "2026-12-01",
  relevant_interests: "Transparent collective action",
  reason_for_outreach: "Their published work discusses collective action.",
  contact_eligibility: "eligible",
  consent_status: "unknown",
  outreach_status: "not_contacted",
  notes: "Temporary synthetic test record.",
  verify_source: true,
  verify_contact_channel: true,
};

async function setup(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), "outreach-dashboard-test-"));
  const app = createApp({
    dbPath: join(directory, "test.sqlite3"),
    ...options,
  });
  await app.ready;
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.port}`;
  const sessionResponse = await fetch(`${base}/api/session`);
  assert.equal(sessionResponse.status, 200);
  const { csrfToken } = await sessionResponse.json();
  return { app, base, csrfToken, dbPath: join(directory, "test.sqlite3") };
}

function call(session, pathname, { method = "GET", body, origin } = {}) {
  const headers = { Accept: "application/json" };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = session.csrfToken;
    headers.Origin = origin ?? session.base;
  }
  return fetch(`${session.base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createProspect(session, overrides = {}) {
  const response = await call(session, "/api/prospects", {
    method: "POST",
    body: { ...sampleRecord, ...overrides },
  });
  assert.equal(response.status, 201);
  return (await response.json()).prospect;
}

test("starts empty, derives metrics from SQLite, and serves the private UI", async (t) => {
  const session = await setup(t);
  const page = await fetch(`${session.base}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Private outreach operations/);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal(page.headers.get("content-security-policy")?.includes("default-src 'self'"), true);
  for (const asset of ["/styles.css", "/app.js"]) {
    const response = await fetch(`${session.base}${asset}`);
    assert.equal(response.status, 200);
  }

  const initial = await (await call(session, "/api/summary")).json();
  assert.deepEqual(initial, {
    total_prospects_researched: 0,
    eligible_prospects: 0,
    drafts_created: 0,
    emails_manually_approved: 0,
    responses_received: 0,
    interested_participants: 0,
    opt_outs: 0,
    confirmed_contributions: 0,
  });

  const prospect = await createProspect(session);
  const beforeConsent = await (await call(session, "/api/summary")).json();
  assert.equal(beforeConsent.total_prospects_researched, 1);
  assert.equal(beforeConsent.eligible_prospects, 0);

  const consent = await call(session, `/api/prospects/${prospect.id}`, {
    method: "PATCH",
    body: { consent_status: "consented" },
  });
  assert.equal(consent.status, 200);
  const afterConsent = await (await call(session, "/api/summary")).json();
  assert.equal(afterConsent.eligible_prospects, 1);

  for (const activity of [
    { event_type: "interested", details: "Interest explicitly recorded." },
    { event_type: "response_received", details: "Response explicitly recorded." },
    {
      event_type: "contribution_confirmed",
      evidence_url: "https://example.test/evidence",
      details: "Evidence-backed test event.",
    },
  ]) {
    const response = await call(session, `/api/prospects/${prospect.id}/activity`, {
      method: "POST",
      body: activity,
    });
    assert.equal(response.status, 201);
  }
  const metrics = await (await call(session, "/api/summary")).json();
  assert.equal(metrics.total_prospects_researched, 1);
  assert.equal(metrics.eligible_prospects, 1);
  assert.equal(metrics.responses_received, 1);
  assert.equal(metrics.interested_participants, 1);
  assert.equal(metrics.confirmed_contributions, 1);
});

test("enforces the 1,000-record cap in both the API and SQLite", async (t) => {
  const session = await setup(t);
  const database = new DatabaseSync(session.dbPath);
  const insert = database.prepare(`
    INSERT INTO prospects (id, full_name, created_at, updated_at)
    VALUES (?, ?, ?, ?)
  `);
  for (let index = 0; index < 1000; index += 1) {
    insert.run(`test-${index}`, `Synthetic ${index}`, "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
  }
  assert.throws(
    () => insert.run("over-limit", "Synthetic over limit", "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"),
    /prospect_limit_reached/,
  );
  database.close();
  const response = await call(session, "/api/prospects", {
    method: "POST",
    body: sampleRecord,
  });
  assert.equal(response.status, 409);
});

test("draft gates require evidence, verified channel, consent, and fail closed", async (t) => {
  const session = await setup(t);
  const subject = "A personally reviewed question";
  const body = "An individually edited English draft.";

  const noConsent = await createProspect(session);
  const noConsentAttempt = await call(session, `/api/prospects/${noConsent.id}/drafts`, {
    method: "POST",
    body: { subject, body },
  });
  assert.equal(noConsentAttempt.status, 409);

  const incompleteEvidence = await createProspect(session, {
    consent_status: "consented",
    verify_source: false,
    verify_contact_channel: false,
  });
  const path = `/api/prospects/${incompleteEvidence.id}/drafts`;
  const noVerification = await call(session, path, {
    method: "POST",
    body: { subject, body },
  });
  assert.equal(noVerification.status, 409);
  await call(session, `/api/prospects/${incompleteEvidence.id}`, {
    method: "PATCH",
    body: { verify_source: true },
  });
  const noChannelVerification = await call(session, path, {
    method: "POST",
    body: { subject, body },
  });
  assert.equal(noChannelVerification.status, 409);
  await call(session, `/api/prospects/${incompleteEvidence.id}`, {
    method: "PATCH",
    body: {
      official_contact_channel: "https://example.test/contact",
      verify_contact_channel: true,
    },
  });
  const contactPageOnly = await call(session, path, {
    method: "POST",
    body: { subject, body },
  });
  assert.equal(contactPageOnly.status, 409);
  assert.equal((await contactPageOnly.json()).error, "gmail_email_required");
  await call(session, `/api/prospects/${incompleteEvidence.id}`, {
    method: "PATCH",
    body: {
      official_contact_channel: sampleRecord.official_contact_channel,
      verify_contact_channel: true,
    },
  });
  await call(session, `/api/prospects/${incompleteEvidence.id}`, {
    method: "PATCH",
    body: { verify_contact_channel: true },
  });
  const unavailable = await call(session, path, {
    method: "POST",
    body: { subject, body },
  });
  assert.equal(unavailable.status, 503);
  assert.equal((await (await call(session, "/api/summary")).json()).drafts_created, 0);
});

test("opt-out is permanent and blocks draft tracking, creation, and approval", async (t) => {
  const session = await setup(t);
  const prospect = await createProspect(session, { consent_status: "consented" });
  const tracked = await call(session, `/api/prospects/${prospect.id}/drafts/track`, {
    method: "POST",
    body: { gmail_draft_id: "temporary-test-gmail-draft-id" },
  });
  assert.equal(tracked.status, 201);
  const draft = (await tracked.json()).draft;

  const optedOut = await call(session, `/api/prospects/${prospect.id}/opt-out`, {
    method: "POST",
    body: {},
  });
  assert.equal(optedOut.status, 200);
  const record = (await optedOut.json()).prospect;
  assert.equal(record.outreach_status, "opted_out");
  assert.equal(record.contact_eligibility, "ineligible");
  assert.equal(record.consent_status, "withdrawn");

  const draftAttempt = await call(session, `/api/prospects/${prospect.id}/drafts`, {
    method: "POST",
    body: { subject: "No outreach", body: "Blocked test." },
  });
  assert.equal(draftAttempt.status, 409);
  const trackAttempt = await call(session, `/api/prospects/${prospect.id}/drafts/track`, {
    method: "POST",
    body: { gmail_draft_id: "another-test-id" },
  });
  assert.equal(trackAttempt.status, 409);
  const approvalAttempt = await call(session, `/api/drafts/${draft.id}/approve`, {
    method: "POST",
    body: {},
  });
  assert.equal(approvalAttempt.status, 409);

  const attemptedRestore = await call(session, `/api/prospects/${prospect.id}`, {
    method: "PATCH",
    body: { consent_status: "consented" },
  });
  assert.equal(attemptedRestore.status, 200);
  const restored = (await attemptedRestore.json()).prospect;
  assert.equal(restored.outreach_status, "opted_out");
  assert.equal(restored.consent_status, "withdrawn");
  assert.equal((await (await call(session, "/api/summary")).json()).opt_outs, 1);
});

test("rejects cross-origin writes, forged hosts, and database paths inside the repository", async (t) => {
  const session = await setup(t);
  const crossOrigin = await call(session, "/api/prospects", {
    method: "POST",
    origin: "https://untrusted.example",
    body: sampleRecord,
  });
  assert.equal(crossOrigin.status, 403);

  const forgedHost = await new Promise((resolveResponse, rejectResponse) => {
    const request = httpRequest({
      hostname: "127.0.0.1",
      port: session.app.port,
      path: "/api/prospects",
      headers: { Host: "attacker.example" },
    }, resolveResponse);
    request.on("error", rejectResponse);
    request.end();
  });
  assert.equal(forgedHost.statusCode, 403);
  assert.throws(() => createApp({ dbPath: resolve("private-test.sqlite3") }), /outside the repository/);
});
