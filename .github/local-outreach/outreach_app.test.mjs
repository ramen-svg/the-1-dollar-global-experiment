import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { createApp } from "./outreach_app.mjs";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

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

function createAlternateDriveTempDirectory() {
  if (process.platform !== "win32") return null;
  const repositoryDrive = parse(REPOSITORY_ROOT).root.toLowerCase();
  const driveRoots = Array.from({ length: 26 }, (_, index) =>
    `${String.fromCharCode(65 + index)}:\\`,
  ).filter((driveRoot) =>
    driveRoot.toLowerCase() !== repositoryDrive && existsSync(driveRoot),
  );
  for (const driveRoot of driveRoots) {
    try {
      return mkdtempSync(join(driveRoot, "outreach-dashboard-cross-drive-"));
    } catch (error) {
      if (!["EACCES", "EPERM", "ENOENT", "ENODEV", "ENXIO"].includes(error.code)) {
        throw error;
      }
    }
  }
  return null;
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
    drafts_tracked: 0,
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

  const missingEvidence = await call(session, `/api/prospects/${prospect.id}`, {
    method: "PATCH",
    body: { consent_status: "consented" },
  });
  assert.equal(missingEvidence.status, 400);
  assert.equal((await missingEvidence.json()).error, "consent_evidence_required");

  const recordWithUnusedEvidence = await createProspect(session, {
    consent_recorded_at: "2026-12-01",
    consent_method: "Previously recorded opt-in",
    verify_source: false,
    verify_contact_channel: false,
  });
  const inferredConsent = await call(session, `/api/prospects/${recordWithUnusedEvidence.id}`, {
    method: "PATCH",
    body: { consent_status: "consented" },
  });
  assert.equal(inferredConsent.status, 400);
  assert.equal((await inferredConsent.json()).error, "consent_evidence_required");

  const consent = await call(session, `/api/prospects/${prospect.id}`, {
    method: "PATCH",
    body: {
      consent_status: "consented",
      consent_recorded_at: "2026-12-01",
      consent_method: "Explicit email reply",
      consent_evidence_url: "https://example.test/consent-evidence",
    },
  });
  assert.equal(consent.status, 200);
  const consented = (await consent.json()).prospect;
  assert.equal(consented.consent_recorded_at, "2026-12-01");
  assert.equal(consented.consent_method, "Explicit email reply");
  assert.equal(consented.consent_evidence_url, "https://example.test/consent-evidence");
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

test("creates a prospect without an outreach status as not contacted", async (t) => {
  const session = await setup(t);
  const record = { ...sampleRecord };
  delete record.outreach_status;
  const response = await call(session, "/api/prospects", {
    method: "POST",
    body: record,
  });

  assert.equal(response.status, 201);
  assert.equal((await response.json()).prospect.outreach_status, "not_contacted");
});

test("preserves an existing outreach status when an update omits it", async (t) => {
  const session = await setup(t);
  const prospect = await createProspect(session, { outreach_status: "approved" });
  const response = await call(session, `/api/prospects/${prospect.id}`, {
    method: "PATCH",
    body: { organization: "Updated Organization" },
  });

  assert.equal(response.status, 200);
  assert.equal((await response.json()).prospect.outreach_status, "approved");
});

test("rejects explicitly invalid outreach statuses", async (t) => {
  const session = await setup(t);
  for (const outreach_status of ["invalid", "", null]) {
    const response = await call(session, "/api/prospects", {
      method: "POST",
      body: { ...sampleRecord, outreach_status },
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "invalid_outreach_status");
  }
});

test("new duplicate email creation is blocked case-insensitively after opt-out", async (t) => {
  const session = await setup(t);
  const prospect = await createProspect(session, {
  official_contact_channel: "Person@Example.test",
  });
  const optOut = await call(session, `/api/prospects/${prospect.id}/opt-out`, {
  method: "POST",
  body: {},
  });
  assert.equal(optOut.status, 200);

  const duplicate = await call(session, "/api/prospects", {
  method: "POST",
  body: {
    ...sampleRecord,
    full_name: "Duplicate Person",
    official_contact_channel: "  person@example.TEST ",
  },
  });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).error, "email_opted_out");
  assert.equal((await (await call(session, "/api/prospects")).json()).prospects.length, 1);
});

test("email updates to a suppressed address are blocked", async (t) => {
  const session = await setup(t);
  const optedOut = await createProspect(session, {
  official_contact_channel: "suppressed@example.test",
  });
  const other = await createProspect(session, {
  full_name: "Other Prospect",
  official_contact_channel: "other@example.test",
  });
  const optOutResponse = await call(session, `/api/prospects/${optedOut.id}/opt-out`, {
  method: "POST",
  body: {},
  });
  assert.equal(optOutResponse.status, 200);

  const update = await call(session, `/api/prospects/${other.id}`, {
  method: "PATCH",
  body: { official_contact_channel: "SUPPRESSED@example.test" },
  });
  assert.equal(update.status, 409);
  assert.equal((await update.json()).error, "email_opted_out");
  const unchanged = (await (await call(session, `/api/prospects/${other.id}`)).json()).prospect;
  assert.equal(unchanged.official_contact_channel, "other@example.test");
});

test("opt-out suppresses every existing duplicate and records activity", async (t) => {
  const session = await setup(t);
  const first = await createProspect(session, {
  official_contact_channel: "duplicate@example.test",
  });
  const second = await createProspect(session, {
  full_name: "Duplicate Record",
  official_contact_channel: " DUPLICATE@EXAMPLE.TEST ",
  });

  const response = await call(session, `/api/prospects/${first.id}/opt-out`, {
  method: "POST",
  body: {},
  });
  assert.equal(response.status, 200);
  const records = (await (await call(session, "/api/prospects")).json()).prospects;
  for (const id of [first.id, second.id]) {
  const record = records.find((item) => item.id === id);
  assert.equal(record.outreach_status, "opted_out");
  assert.equal(record.contact_eligibility, "ineligible");
  assert.equal(record.consent_status, "withdrawn");
  }
  const secondDetails = (await (await call(session, `/api/prospects/${second.id}`)).json());
  assert.ok(secondDetails.activity.some((event) => event.event_type === "opt_out_recorded"));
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

test("requires explicit consent method and date, and safely migrates legacy records", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "outreach-dashboard-legacy-"));
  const dbPath = join(directory, "legacy.sqlite3");
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE prospects (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      organization TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      professional_role TEXT NOT NULL DEFAULT '',
      public_profile_url TEXT NOT NULL DEFAULT '',
      official_contact_channel TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      research_date TEXT NOT NULL DEFAULT '',
      relevant_interests TEXT NOT NULL DEFAULT '',
      reason_for_outreach TEXT NOT NULL DEFAULT '',
      contact_eligibility TEXT NOT NULL DEFAULT 'unknown',
      consent_status TEXT NOT NULL DEFAULT 'unknown',
      outreach_status TEXT NOT NULL DEFAULT 'not_contacted',
      source_verified_at TEXT,
      contact_channel_verified_at TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE activity (
      id TEXT PRIMARY KEY,
      prospect_id TEXT NOT NULL REFERENCES prospects(id),
      event_type TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      evidence_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE drafts (
      id TEXT PRIMARY KEY,
      prospect_id TEXT NOT NULL REFERENCES prospects(id),
      gmail_draft_id TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      approved_at TEXT
    );
  `);
  const legacyInsert = legacyDb.prepare(`
    INSERT INTO prospects (
      id, full_name, official_contact_channel, contact_eligibility,
      consent_status, outreach_status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const legacyConsentedId = "00000000-0000-4000-8000-000000000001";
  const legacyOptedOutId = "00000000-0000-4000-8000-000000000002";
  const legacyDuplicateId = "00000000-0000-4000-8000-000000000003";
  legacyInsert.run(legacyConsentedId, "Legacy Consented", "", "unknown", "consented", "not_contacted", "2026-12-01", "2026-12-01");
  legacyInsert.run(legacyOptedOutId, "Legacy Opted Out", "Migrated@example.test", "ineligible", "withdrawn", "opted_out", "2026-12-01", "2026-12-01");
  legacyInsert.run(legacyDuplicateId, "Legacy Duplicate", " migrated@EXAMPLE.test ", "eligible", "consented", "interested", "2026-12-01", "2026-12-01");
  legacyDb.prepare(`
    INSERT INTO activity (id, prospect_id, event_type, details, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run("legacy-history-1", legacyOptedOutId, "opt_out_recorded", "Original opt-out event.", "2026-12-01T00:00:00.000Z");
  legacyDb.prepare(`
    INSERT INTO activity (id, prospect_id, event_type, details, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run("legacy-history-2", legacyDuplicateId, "interested", "Existing activity to preserve.", "2026-12-01T00:00:00.000Z");
  legacyDb.prepare(`
    INSERT INTO drafts (id, prospect_id, gmail_draft_id, created_at)
    VALUES (?, ?, ?, ?)
  `).run("legacy-draft-1", legacyDuplicateId, "legacy-gmail-draft-id", "2026-12-01T00:00:00.000Z");
  legacyDb.close();

  const app = createApp({ dbPath });
  await app.ready;
  let migratedDb;
  let missingMethod;
  t.after(async () => {
    await app.close();
    if (missingMethod) await missingMethod.close();
    if (migratedDb) migratedDb.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${app.port}`;
  const records = (await (await fetch(`${base}/api/prospects`)).json()).prospects;
  const migratedConsent = records.find((record) => record.id === legacyConsentedId);
  const optedOut = records.find((record) => record.id === legacyOptedOutId);
  const duplicate = records.find((record) => record.id === legacyDuplicateId);
  assert.equal(migratedConsent.consent_status, "unknown");
  assert.equal(migratedConsent.consent_recorded_at, null);
  assert.equal(migratedConsent.consent_method, null);
  assert.equal(optedOut.outreach_status, "opted_out");
  assert.equal(duplicate.outreach_status, "opted_out");
  assert.equal(duplicate.contact_eligibility, "ineligible");
  assert.equal(duplicate.consent_status, "withdrawn");

  const detailsResponse = await fetch(`${base}/api/prospects/${legacyConsentedId}`);
  assert.equal(detailsResponse.status, 200, await detailsResponse.clone().text());
  const details = await detailsResponse.json();
  assert.equal(
    details.activity.filter((event) => event.event_type === "legacy_consent_unverified").length,
    1,
  );

  const duplicateDetails = await (await fetch(`${base}/api/prospects/${legacyDuplicateId}`)).json();
  assert.ok(duplicateDetails.activity.some((event) => event.event_type === "interested"));
  assert.ok(duplicateDetails.activity.some((event) => event.event_type === "opt_out_migrated"));
  assert.equal(duplicateDetails.drafts.length, 1);
  assert.equal(duplicateDetails.drafts[0].gmail_draft_id, "legacy-gmail-draft-id");

  migratedDb = new DatabaseSync(dbPath);
  const columns = migratedDb.prepare("PRAGMA table_info(prospects)").all().map((column) => column.name);
  assert.ok(columns.includes("consent_recorded_at"));
  assert.ok(columns.includes("consent_method"));
  assert.ok(columns.includes("consent_evidence_url"));
  assert.equal(
    migratedDb.prepare("SELECT normalized_email FROM email_suppressions").get().normalized_email,
    "migrated@example.test",
  );
  migratedDb.close();
  migratedDb = null;

  missingMethod = createApp({ dbPath: join(directory, "new.sqlite3") });
  await missingMethod.ready;
  const sessionResponse = await fetch(`http://127.0.0.1:${missingMethod.port}/api/session`);
  const { csrfToken } = await sessionResponse.json();
  const consentRecord = {
    ...sampleRecord,
    consent_status: "consented",
    consent_recorded_at: "2026-12-01",
    consent_method: "",
  };
  const missingMethodResponse = await fetch(`http://127.0.0.1:${missingMethod.port}/api/prospects`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      Origin: `http://127.0.0.1:${missingMethod.port}`,
    },
    body: JSON.stringify(consentRecord),
  });
  assert.equal(missingMethodResponse.status, 400);
  assert.equal((await missingMethodResponse.json()).error, "consent_evidence_required");

  consentRecord.consent_method = "Explicit signed form";
  delete consentRecord.consent_recorded_at;
  const missingDateResponse = await fetch(`http://127.0.0.1:${missingMethod.port}/api/prospects`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      Origin: `http://127.0.0.1:${missingMethod.port}`,
    },
    body: JSON.stringify(consentRecord),
  });
  assert.equal(missingDateResponse.status, 400);
  assert.equal((await missingDateResponse.json()).error, "consent_evidence_required");

  consentRecord.consent_recorded_at = "2026-12-01";
  consentRecord.consent_evidence_url = "https://example.test/consent";
  const validConsentResponse = await fetch(`http://127.0.0.1:${missingMethod.port}/api/prospects`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      Origin: `http://127.0.0.1:${missingMethod.port}`,
    },
    body: JSON.stringify(consentRecord),
  });
  assert.equal(validConsentResponse.status, 201);
  const validConsent = (await validConsentResponse.json()).prospect;
  assert.equal(validConsent.consent_status, "consented");
  assert.equal(validConsent.consent_recorded_at, "2026-12-01");
  assert.equal(validConsent.consent_method, "Explicit signed form");
  assert.equal(validConsent.consent_evidence_url, "https://example.test/consent");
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
    consent_recorded_at: "2026-12-01",
    consent_method: "Explicit email reply",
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
  assert.equal((await (await call(session, "/api/summary")).json()).drafts_tracked, 0);
});

test("opt-out is permanent and blocks draft tracking, creation, and approval", async (t) => {
  const session = await setup(t);
  const prospect = await createProspect(session, {
    consent_status: "consented",
    consent_recorded_at: "2026-12-01",
    consent_method: "Explicit email reply",
  });
  const tracked = await call(session, `/api/prospects/${prospect.id}/drafts/track`, {
    method: "POST",
    body: { gmail_draft_id: "temporary-test-gmail-draft-id" },
  });
  assert.equal(tracked.status, 201);
  const draft = (await tracked.json()).draft;
  const trackedMetrics = await (await call(session, "/api/summary")).json();
  assert.equal(trackedMetrics.drafts_tracked, 1);

  const approved = await call(session, `/api/drafts/${draft.id}/approve`, {
    method: "POST",
    body: {},
  });
  assert.equal(approved.status, 200);
  const approvedMetrics = await (await call(session, "/api/summary")).json();
  assert.equal(approvedMetrics.emails_manually_approved, 1);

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
    body: {
      consent_status: "consented",
      consent_recorded_at: "2026-12-02",
      consent_method: "Explicit renewed reply",
    },
  });
  assert.equal(attemptedRestore.status, 200);
  const restored = (await (await call(session, `/api/prospects/${prospect.id}`)).json()).prospect;
  assert.equal(restored.outreach_status, "opted_out");
  assert.equal(restored.consent_status, "withdrawn");
  assert.equal(restored.consent_recorded_at, "2026-12-01");
  assert.equal(restored.consent_method, "Explicit email reply");
  assert.equal((await (await call(session, "/api/summary")).json()).opt_outs, 1);
});

test("opted-out contact channel cannot change and its suppression entry stays intact", async (t) => {
  const session = await setup(t);
  const prospect = await createProspect(session, {
    official_contact_channel: "Original@Example.test",
  });
  const optOut = await call(session, `/api/prospects/${prospect.id}/opt-out`, {
    method: "POST",
    body: {},
  });
  assert.equal(optOut.status, 200);

  const database = new DatabaseSync(session.dbPath);
  try {
    const before = database.prepare(`
      SELECT normalized_email, created_at, source_prospect_id
      FROM email_suppressions WHERE normalized_email = ?
    `).get("original@example.test");
    assert.ok(before);

    const update = await call(session, `/api/prospects/${prospect.id}`, {
      method: "PATCH",
      body: { official_contact_channel: "new-address@example.test" },
    });
    assert.equal(update.status, 409);
    assert.equal((await update.json()).error, "opted_out_contact_channel_immutable");

    const current = (await (await call(session, `/api/prospects/${prospect.id}`)).json()).prospect;
    assert.equal(current.official_contact_channel, "Original@Example.test");
    assert.equal(current.outreach_status, "opted_out");
    assert.equal(current.contact_eligibility, "ineligible");
    assert.equal(current.consent_status, "withdrawn");

    const after = database.prepare(`
      SELECT normalized_email, created_at, source_prospect_id
      FROM email_suppressions WHERE normalized_email = ?
    `).get("original@example.test");
    assert.deepEqual(after, before);
    assert.equal(
      database.prepare(`
        SELECT COUNT(*) AS count FROM email_suppressions
        WHERE normalized_email = 'new-address@example.test'
      `).get().count,
      0,
    );
  } finally {
    database.close();
  }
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
  assert.throws(() => createApp({ dbPath: REPOSITORY_ROOT }), /outside the repository/);
  assert.throws(
    () => createApp({
      dbPath: resolve(REPOSITORY_ROOT, ".github", "local-outreach", "private-test.sqlite3"),
    }),
    /outside the repository/,
  );
});

test("accepts a temporary SQLite database on another Windows drive when available", async (t) => {
  const directory = createAlternateDriveTempDirectory();
  if (!directory) {
    t.skip("No alternate writable Windows drive is accessible.");
    return;
  }

  let app;
  try {
    app = createApp({ dbPath: join(directory, "test.sqlite3") });
    await app.ready;
  } finally {
    if (app) await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
