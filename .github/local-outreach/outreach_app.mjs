import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = resolve(ROOT, "..", "..");
const MAX_PROSPECTS = 1000;
const MAX_BODY_BYTES = 64 * 1024;
const ELIGIBILITY = new Set(["unknown", "eligible", "ineligible"]);
const CONSENT = new Set(["unknown", "consented", "not_consented", "withdrawn"]);
const OUTREACH = new Set([
  "not_contacted",
  "draft_created",
  "approved",
  "responded",
  "interested",
  "opted_out",
  "contribution_confirmed",
  "closed",
]);
const EVENT_TYPES = new Set([
  "response_received",
  "interested",
  "contribution_confirmed",
]);

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

class DraftIntegrationUnavailableError extends Error {}

function assertOutsideRepository(dbPath) {
  const resolvedPath = resolve(dbPath);
  const fromRoot = relative(REPOSITORY_ROOT, resolvedPath);
  if (
    fromRoot === "" ||
    (!isAbsolute(fromRoot) &&
      fromRoot !== ".." &&
      !fromRoot.startsWith(`..${sep}`))
  ) {
    throw new Error("The prospect database must be outside the repository.");
  }
  return resolvedPath;
}

function defaultDatabasePath() {
  const userData = process.env.APPDATA || resolve(homedir(), "AppData", "Roaming");
  return resolve(userData, "The $1 Global Experiment", "outreach.sqlite3");
}

function openDatabase(dbPath) {
  const safePath = assertOutsideRepository(dbPath);
  mkdirSync(dirname(safePath), { recursive: true });
  const db = new DatabaseSync(safePath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = DELETE;
    PRAGMA secure_delete = ON;
    PRAGMA trusted_schema = OFF;
    CREATE TABLE IF NOT EXISTS prospects (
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
      contact_eligibility TEXT NOT NULL DEFAULT 'unknown'
        CHECK (contact_eligibility IN ('unknown', 'eligible', 'ineligible')),
      consent_status TEXT NOT NULL DEFAULT 'unknown'
        CHECK (consent_status IN ('unknown', 'consented', 'not_consented', 'withdrawn')),
      consent_recorded_at TEXT,
      consent_method TEXT,
      consent_evidence_url TEXT,
      outreach_status TEXT NOT NULL DEFAULT 'not_contacted'
        CHECK (outreach_status IN (
          'not_contacted', 'draft_created', 'approved', 'responded',
          'interested', 'opted_out', 'contribution_confirmed', 'closed'
        )),
      source_verified_at TEXT,
      contact_channel_verified_at TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity (
      id TEXT PRIMARY KEY,
      prospect_id TEXT NOT NULL REFERENCES prospects(id),
      event_type TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      evidence_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS drafts (
      id TEXT PRIMARY KEY,
      prospect_id TEXT NOT NULL REFERENCES prospects(id),
      gmail_draft_id TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      approved_at TEXT
    );
    CREATE TABLE IF NOT EXISTS email_suppressions (
      normalized_email TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      source_prospect_id TEXT REFERENCES prospects(id)
    );
    CREATE INDEX IF NOT EXISTS activity_prospect_created
      ON activity(prospect_id, created_at);
    CREATE INDEX IF NOT EXISTS drafts_prospect_created
      ON drafts(prospect_id, created_at);
    CREATE TRIGGER IF NOT EXISTS prospect_record_limit
      BEFORE INSERT ON prospects
      WHEN (SELECT COUNT(*) FROM prospects) >= 1000
      BEGIN
        SELECT RAISE(ABORT, 'prospect_limit_reached');
      END;
  `);
  migrateConsentEvidence(db);
  migrateEmailSuppressions(db);
  return db;
}

function migrateConsentEvidence(db) {
  const columns = new Set(
    db.prepare("PRAGMA table_info(prospects)").all().map((column) => column.name),
  );
  const additions = [
    ["consent_recorded_at", "TEXT"],
    ["consent_method", "TEXT"],
    ["consent_evidence_url", "TEXT"],
  ];

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [name, type] of additions) {
      if (!columns.has(name)) {
        db.exec(`ALTER TABLE prospects ADD COLUMN ${name} ${type}`);
      }
    }

    const unsubstantiatedConsents = db.prepare(`
      SELECT id FROM prospects
      WHERE consent_status = 'consented'
        AND (
          consent_recorded_at IS NULL OR trim(consent_recorded_at) = ''
          OR consent_method IS NULL OR trim(consent_method) = ''
        )
    `).all();
    const logMigration = db.prepare(`
      INSERT INTO activity (id, prospect_id, event_type, details, created_at)
      VALUES (?, ?, 'legacy_consent_unverified', 'Consent status set to unknown because the previous record had no method/date evidence.', ?)
    `);
    const updatedAt = now();
    for (const { id } of unsubstantiatedConsents) {
      logMigration.run(randomUUID(), id, updatedAt);
    }
    db.prepare(`
      UPDATE prospects SET consent_status = 'unknown', updated_at = ?
      WHERE consent_status = 'consented'
        AND (
          consent_recorded_at IS NULL OR trim(consent_recorded_at) = ''
          OR consent_method IS NULL OR trim(consent_method) = ''
        )
    `).run(updatedAt);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function normalizeEmailAddress(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return isEmailRecipient(normalized) ? normalized : null;
}

function assertEmailNotSuppressed(db, email) {
  const normalizedEmail = normalizeEmailAddress(email);
  if (
    normalizedEmail &&
    db.prepare("SELECT 1 FROM email_suppressions WHERE normalized_email = ?")
      .get(normalizedEmail)
  ) {
    throw new HttpError(409, "email_opted_out");
  }
}

function withImmediateTransaction(db, operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function ensureOptOutActivity(db, prospectId, eventType, details) {
  const existing = db.prepare(`
    SELECT 1 FROM activity
    WHERE prospect_id = ?
      AND event_type IN ('opt_out_recorded', 'opt_out_migrated')
    LIMIT 1
  `).get(prospectId);
  if (!existing) addActivity(db, prospectId, eventType, details);
}

function migrateEmailSuppressions(db) {
  withImmediateTransaction(db, () => {
    const legacyOptOuts = db.prepare(`
      SELECT id, official_contact_channel FROM prospects
      WHERE outreach_status = 'opted_out'
    `).all();
    const insertSuppression = db.prepare(`
      INSERT OR IGNORE INTO email_suppressions
        (normalized_email, created_at, source_prospect_id)
      VALUES (?, ?, ?)
    `);
    for (const record of legacyOptOuts) {
      const email = normalizeEmailAddress(record.official_contact_channel);
      if (email) insertSuppression.run(email, now(), record.id);
    }

    const suppressedEmails = new Set(
      db.prepare("SELECT normalized_email FROM email_suppressions")
        .all()
        .map((row) => row.normalized_email),
    );
    if (suppressedEmails.size === 0) return;

    const records = db.prepare(`
      SELECT id, official_contact_channel, outreach_status,
             contact_eligibility, consent_status
      FROM prospects
    `).all();
    const updateSuppressed = db.prepare(`
      UPDATE prospects
      SET outreach_status = 'opted_out',
          contact_eligibility = 'ineligible',
          consent_status = 'withdrawn',
          updated_at = ?
      WHERE id = ?
    `);
    for (const record of records) {
      const email = normalizeEmailAddress(record.official_contact_channel);
      if (!email || !suppressedEmails.has(email)) continue;
      const needsUpdate =
        record.outreach_status !== "opted_out" ||
        record.contact_eligibility !== "ineligible" ||
        record.consent_status !== "withdrawn";
      if (needsUpdate) {
        updateSuppressed.run(now(), record.id);
      }
      ensureOptOutActivity(
        db,
        record.id,
        "opt_out_migrated",
        "Suppressed from a durable opted-out email address during startup migration.",
      );
    }
  });
}

function now() {
  return new Date().toISOString();
}

function cleanText(value, field, limit, required = false) {
  if (typeof value !== "string") {
    throw new HttpError(400, `invalid_${field}`);
  }
  const cleaned = value.trim();
  if (required && !cleaned) {
    throw new HttpError(400, `required_${field}`);
  }
  if (cleaned.length > limit) {
    throw new HttpError(400, `too_long_${field}`);
  }
  return cleaned;
}

function cleanDate(value, field, required = false) {
  const text = cleanText(value, field, 10, required);
  if (!text) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new HttpError(400, `invalid_${field}`);
  }
  const date = new Date(`${text}T00:00:00.000Z`);
  if (date.toISOString().slice(0, 10) !== text) {
    throw new HttpError(400, `invalid_${field}`);
  }
  if (text > new Date().toISOString().slice(0, 10)) {
    throw new HttpError(400, `future_${field}`);
  }
  return text;
}

function cleanUrl(value, field, required = false) {
  const text = cleanText(value, field, 2048, required);
  if (!text) return "";
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new HttpError(400, `invalid_${field}`);
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new HttpError(400, `invalid_${field}`);
  }
  return url.toString();
}

function normalizeProspect(input, existing = null) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "invalid_record");
  }
  const fields = {
    full_name: cleanText(input.full_name, "full_name", 200, true),
    organization: cleanText(input.organization, "organization", 200),
    country: cleanText(input.country, "country", 120),
    professional_role: cleanText(input.professional_role, "professional_role", 200),
    public_profile_url: cleanUrl(input.public_profile_url, "public_profile_url"),
    official_contact_channel: cleanText(input.official_contact_channel, "official_contact_channel", 500),
    source_url: cleanUrl(input.source_url, "source_url"),
    research_date: cleanDate(input.research_date, "research_date"),
    relevant_interests: cleanText(input.relevant_interests, "relevant_interests", 2000),
    reason_for_outreach: cleanText(input.reason_for_outreach, "reason_for_outreach", 2000),
    contact_eligibility: input.contact_eligibility,
    consent_status: input.consent_status,
    consent_recorded_at: cleanDate(
      input.consent_recorded_at ?? existing?.consent_recorded_at ?? "",
      "consent_recorded_at",
    ),
    consent_method: cleanText(
      input.consent_method ?? existing?.consent_method ?? "",
      "consent_method",
      200,
    ),
    consent_evidence_url: cleanUrl(
      input.consent_evidence_url ?? existing?.consent_evidence_url ?? "",
      "consent_evidence_url",
    ),
    outreach_status: Object.hasOwn(input, "outreach_status")
      ? input.outreach_status
      : existing?.outreach_status ?? "not_contacted",
    notes: cleanText(input.notes, "notes", 4000),
  };
  if (!ELIGIBILITY.has(fields.contact_eligibility)) {
    throw new HttpError(400, "invalid_contact_eligibility");
  }
  if (!CONSENT.has(fields.consent_status)) {
    throw new HttpError(400, "invalid_consent_status");
  }
  if (!OUTREACH.has(fields.outreach_status)) {
    throw new HttpError(400, "invalid_outreach_status");
  }
  if (
    fields.consent_status === "consented" &&
    (
      !fields.consent_recorded_at ||
      !fields.consent_method
    )
  ) {
    throw new HttpError(400, "consent_evidence_required");
  }

  const sourceVerified = input.verify_source === undefined
    ? Boolean(
        existing?.source_verified_at &&
        fields.source_url === existing.source_url &&
        fields.research_date === existing.research_date,
      )
    : input.verify_source === true;
  const channelVerified = input.verify_contact_channel === undefined
    ? Boolean(
        existing?.contact_channel_verified_at &&
        fields.official_contact_channel === existing.official_contact_channel,
      )
    : input.verify_contact_channel === true;
  if (sourceVerified && (!fields.source_url || !fields.research_date)) {
    throw new HttpError(400, "source_url_and_research_date_required");
  }
  if (channelVerified && !fields.official_contact_channel) {
    throw new HttpError(400, "official_contact_channel_required");
  }
  if (existing?.outreach_status === "opted_out") {
    fields.outreach_status = "opted_out";
    fields.contact_eligibility = "ineligible";
    fields.consent_status = "withdrawn";
    fields.consent_recorded_at = existing.consent_recorded_at || null;
    fields.consent_method = existing.consent_method || null;
    fields.consent_evidence_url = existing.consent_evidence_url || null;
  }

  return {
    ...fields,
    source_verified_at: sourceVerified ? now() : null,
    contact_channel_verified_at: channelVerified ? now() : null,
  };
}

function addActivity(db, prospectId, eventType, details = "", evidenceUrl = "") {
  db.prepare(`
    INSERT INTO activity (id, prospect_id, event_type, details, evidence_url, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(randomUUID(), prospectId, eventType, details, evidenceUrl, now());
}

function findProspect(db, id) {
  const prospect = db.prepare("SELECT * FROM prospects WHERE id = ?").get(id);
  if (!prospect) throw new HttpError(404, "prospect_not_found");
  return prospect;
}

function isEmailRecipient(value) {
  return typeof value === "string" &&
    /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value);
}

function ensureDraftEligible(prospect) {
  if (prospect.outreach_status === "opted_out") {
    throw new HttpError(409, "prospect_opted_out");
  }
  if (
    prospect.contact_eligibility !== "eligible" ||
    prospect.consent_status !== "consented" ||
    !prospect.consent_recorded_at ||
    !prospect.consent_method ||
    !prospect.source_verified_at ||
    !prospect.contact_channel_verified_at ||
    !prospect.official_contact_channel
  ) {
    throw new HttpError(409, "prospect_not_eligible_for_draft");
  }
  if (!isEmailRecipient(prospect.official_contact_channel)) {
    throw new HttpError(409, "gmail_email_required");
  }
}

function summary(db) {
  const result = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM prospects
        WHERE source_verified_at IS NOT NULL
          AND source_url <> '' AND research_date <> '') AS total_prospects_researched,
      (SELECT COUNT(*) FROM prospects
        WHERE contact_eligibility = 'eligible'
          AND consent_status = 'consented'
          AND consent_recorded_at IS NOT NULL AND consent_recorded_at <> ''
          AND consent_method IS NOT NULL AND consent_method <> ''
          AND outreach_status <> 'opted_out'
          AND source_verified_at IS NOT NULL
          AND contact_channel_verified_at IS NOT NULL
          AND official_contact_channel <> '') AS eligible_prospects,
      (SELECT COUNT(*) FROM drafts) AS drafts_tracked,
      (SELECT COUNT(*) FROM drafts WHERE approved_at IS NOT NULL) AS emails_manually_approved,
      (SELECT COUNT(*) FROM activity WHERE event_type = 'response_received') AS responses_received,
      (SELECT COUNT(DISTINCT prospect_id) FROM activity WHERE event_type = 'interested') AS interested_participants,
      (SELECT COUNT(*) FROM prospects WHERE outreach_status = 'opted_out') AS opt_outs,
      (SELECT COUNT(*) FROM activity WHERE event_type = 'contribution_confirmed') AS confirmed_contributions
  `).get();
  return Object.fromEntries(
    Object.entries(result).map(([key, value]) => [key, Number(value)]),
  );
}

function readJson(request) {
  return new Promise((resolveBody, reject) => {
    let body = "";
    let size = 0;
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, "request_too_large"));
        request.destroy();
        return;
      }
      body += chunk;
    });
    request.on("end", () => {
      try {
        resolveBody(JSON.parse(body || "{}"));
      } catch {
        reject(new HttpError(400, "invalid_json"));
      }
    });
    request.on("error", () => reject(new HttpError(400, "request_failed")));
  });
}

function sendJson(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

const STATIC_FILES = new Map([
  ["/", ["outreach-dashboard.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["outreach-dashboard.css", "text/css; charset=utf-8"]],
  ["/app.js", ["outreach-dashboard.js", "text/javascript; charset=utf-8"]],
]);

export function createApp({
  dbPath = process.env.OUTREACH_DB_PATH || defaultDatabasePath(),
  listenPort = 0,
  draftAdapter = async () => {
    throw new DraftIntegrationUnavailableError();
  },
} = {}) {
  const db = openDatabase(dbPath);
  const csrfToken = randomBytes(32).toString("base64url");
  let port = 0;
  const server = createServer(async (request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    try {
      const expectedHost = `127.0.0.1:${port}`;
      if (request.headers.host !== expectedHost) {
        throw new HttpError(403, "invalid_host");
      }

      const method = request.method || "GET";
      const url = new URL(request.url || "/", `http://${expectedHost}`);
      if (method === "GET" && STATIC_FILES.has(url.pathname)) {
        const [fileName, contentType] = STATIC_FILES.get(url.pathname);
        response.writeHead(200, { "Content-Type": contentType });
        response.end(readFileSync(resolve(ROOT, fileName)));
        return;
      }

      if (url.pathname.startsWith("/api/")) {
        if (!["GET", "POST", "PATCH"].includes(method)) {
          throw new HttpError(405, "method_not_allowed");
        }
        if (method !== "GET") {
          if (request.headers.origin !== `http://${expectedHost}`) {
            throw new HttpError(403, "invalid_origin");
          }
          const suppliedToken = request.headers["x-csrf-token"];
          if (
            typeof suppliedToken !== "string" ||
            suppliedToken.length !== csrfToken.length ||
            !timingSafeEqual(Buffer.from(suppliedToken), Buffer.from(csrfToken))
          ) {
            throw new HttpError(403, "invalid_csrf_token");
          }
          if (!String(request.headers["content-type"] || "").startsWith("application/json")) {
            throw new HttpError(415, "json_required");
          }
        }

        if (method === "GET" && url.pathname === "/api/session") {
          sendJson(response, 200, { csrfToken });
          return;
        }
        if (method === "GET" && url.pathname === "/api/summary") {
          sendJson(response, 200, summary(db));
          return;
        }
        if (method === "GET" && url.pathname === "/api/prospects") {
          const prospects = db.prepare(`
            SELECT * FROM prospects ORDER BY updated_at DESC, full_name COLLATE NOCASE
          `).all();
          sendJson(response, 200, { prospects });
          return;
        }
        const prospectGetMatch = url.pathname.match(/^\/api\/prospects\/([0-9a-f-]+)$/i);
        if (method === "GET" && prospectGetMatch) {
          const prospect = findProspect(db, prospectGetMatch[1]);
          const activity = db.prepare(`
            SELECT event_type, details, evidence_url, created_at
            FROM activity WHERE prospect_id = ? ORDER BY created_at DESC
          `).all(prospect.id);
          const drafts = db.prepare(`
            SELECT id, gmail_draft_id, created_at, approved_at
            FROM drafts WHERE prospect_id = ? ORDER BY created_at DESC
          `).all(prospect.id);
          sendJson(response, 200, { prospect, activity, drafts });
          return;
        }

        if (method === "POST" && url.pathname === "/api/prospects") {
          const input = await readJson(request);
          const record = normalizeProspect(input);
          const created = withImmediateTransaction(db, () => {
            assertEmailNotSuppressed(db, record.official_contact_channel);
            const count = Number(db.prepare("SELECT COUNT(*) AS count FROM prospects").get().count);
            if (count >= MAX_PROSPECTS) throw new HttpError(409, "prospect_limit_reached");
            const id = randomUUID();
            const timestamp = now();
            db.prepare(`
              INSERT INTO prospects (
                id, full_name, organization, country, professional_role,
                public_profile_url, official_contact_channel, source_url, research_date,
                relevant_interests, reason_for_outreach, contact_eligibility, consent_status,
                consent_recorded_at, consent_method, consent_evidence_url, outreach_status,
                source_verified_at, contact_channel_verified_at, notes, created_at, updated_at
              ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
              )
            `).run(
              id, record.full_name, record.organization, record.country,
              record.professional_role, record.public_profile_url,
              record.official_contact_channel, record.source_url, record.research_date,
              record.relevant_interests, record.reason_for_outreach,
              record.contact_eligibility, record.consent_status,
              record.consent_recorded_at || null, record.consent_method || null,
              record.consent_evidence_url || null,
              record.outreach_status,
              record.source_verified_at, record.contact_channel_verified_at,
              record.notes, timestamp, timestamp,
            );
            addActivity(db, id, "prospect_created");
            if (record.source_verified_at) addActivity(db, id, "source_verified");
            if (record.contact_channel_verified_at) addActivity(db, id, "contact_channel_verified");
            return findProspect(db, id);
          });
          sendJson(response, 201, { prospect: created });
          return;
        }

        const optOutMatch = url.pathname.match(/^\/api\/prospects\/([0-9a-f-]+)\/opt-out$/i);
        if (method === "POST" && optOutMatch) {
          const id = optOutMatch[1];
          const updated = withImmediateTransaction(db, () => {
            const prospect = findProspect(db, id);
            const normalizedEmail = normalizeEmailAddress(prospect.official_contact_channel);
            if (!normalizedEmail) throw new HttpError(400, "opt_out_email_required");
            db.prepare(`
              INSERT OR IGNORE INTO email_suppressions
                (normalized_email, created_at, source_prospect_id)
              VALUES (?, ?, ?)
            `).run(normalizedEmail, now(), id);
            const matchingRecords = db.prepare(`
              SELECT id, official_contact_channel, outreach_status,
                     contact_eligibility, consent_status
              FROM prospects
            `).all().filter((record) =>
              normalizeEmailAddress(record.official_contact_channel) === normalizedEmail
            );
            const updateSuppressed = db.prepare(`
              UPDATE prospects
              SET outreach_status = 'opted_out',
                  contact_eligibility = 'ineligible',
                  consent_status = 'withdrawn',
                  updated_at = ?
              WHERE id = ?
            `);
            for (const record of matchingRecords) {
              const needsUpdate =
                record.outreach_status !== "opted_out" ||
                record.contact_eligibility !== "ineligible" ||
                record.consent_status !== "withdrawn";
              if (needsUpdate) {
                updateSuppressed.run(now(), record.id);
              }
              ensureOptOutActivity(
                db,
                record.id,
                "opt_out_recorded",
                "Opt-out applied to all records matching this email address.",
              );
            }
            return findProspect(db, id);
          });
          sendJson(response, 200, { prospect: updated });
          return;
        }

        const activityMatch = url.pathname.match(/^\/api\/prospects\/([0-9a-f-]+)\/activity$/i);
        if (method === "POST" && activityMatch) {
          const id = activityMatch[1];
          const prospect = findProspect(db, id);
          const input = await readJson(request);
          if (!EVENT_TYPES.has(input.event_type)) throw new HttpError(400, "invalid_event_type");
          if (prospect.outreach_status === "opted_out") {
            throw new HttpError(409, "prospect_opted_out");
          }
          const details = cleanText(input.details ?? "", "details", 2000);
          const evidenceUrl = cleanUrl(input.evidence_url ?? "", "evidence_url");
          if (input.event_type === "contribution_confirmed" && !evidenceUrl) {
            throw new HttpError(400, "contribution_evidence_required");
          }
          addActivity(db, id, input.event_type, details, evidenceUrl);
          const nextStatus = {
            response_received: "responded",
            interested: "interested",
            contribution_confirmed: "contribution_confirmed",
          }[input.event_type];
          db.prepare("UPDATE prospects SET outreach_status = ?, updated_at = ? WHERE id = ?")
            .run(nextStatus, now(), id);
          sendJson(response, 201, { prospect: findProspect(db, id) });
          return;
        }

        const draftMatch = url.pathname.match(/^\/api\/prospects\/([0-9a-f-]+)\/drafts$/i);
        if (method === "POST" && draftMatch) {
          const prospect = findProspect(db, draftMatch[1]);
          const input = await readJson(request);
          const subject = cleanText(input.subject, "subject", 200, true);
          const body = cleanText(input.body, "body", 10000, true);
          ensureDraftEligible(prospect);
          try {
            const result = await draftAdapter({
              to: prospect.official_contact_channel,
              subject,
              body,
              prospectId: prospect.id,
            });
            if (!result || typeof result.gmailDraftId !== "string" || !result.gmailDraftId.trim()) {
              throw new DraftIntegrationUnavailableError();
            }
            const draftId = randomUUID();
            const createdAt = now();
            db.prepare(`
              INSERT INTO drafts (id, prospect_id, gmail_draft_id, created_at)
              VALUES (?, ?, ?, ?)
            `).run(draftId, prospect.id, result.gmailDraftId, createdAt);
            db.prepare(`
              UPDATE prospects SET outreach_status = 'draft_created', updated_at = ? WHERE id = ?
            `).run(createdAt, prospect.id);
            addActivity(db, prospect.id, "draft_created");
            sendJson(response, 201, { draft: { id: draftId, created_at: createdAt } });
          } catch (error) {
            if (error instanceof DraftIntegrationUnavailableError) {
              throw new HttpError(503, "draft_integration_unavailable");
            }
            throw new HttpError(502, "draft_creation_failed");
          }
          return;
        }

        const trackDraftMatch = url.pathname.match(/^\/api\/prospects\/([0-9a-f-]+)\/drafts\/track$/i);
        if (method === "POST" && trackDraftMatch) {
          const prospect = findProspect(db, trackDraftMatch[1]);
          const input = await readJson(request);
          const gmailDraftId = cleanText(input.gmail_draft_id, "gmail_draft_id", 500, true);
          ensureDraftEligible(prospect);
          const id = randomUUID();
          const createdAt = now();
          if (db.prepare("SELECT 1 FROM drafts WHERE gmail_draft_id = ?").get(gmailDraftId)) {
            throw new HttpError(409, "draft_already_tracked");
          }
          db.prepare(`
            INSERT INTO drafts (id, prospect_id, gmail_draft_id, created_at)
            VALUES (?, ?, ?, ?)
          `).run(id, prospect.id, gmailDraftId, createdAt);
          db.prepare(`
            UPDATE prospects SET outreach_status = 'draft_created', updated_at = ? WHERE id = ?
          `).run(createdAt, prospect.id);
          addActivity(db, prospect.id, "draft_tracked");
          sendJson(response, 201, { draft: { id, created_at: createdAt } });
          return;
        }

        const approveMatch = url.pathname.match(/^\/api\/drafts\/([0-9a-f-]+)\/approve$/i);
        if (method === "POST" && approveMatch) {
          const draft = db.prepare("SELECT * FROM drafts WHERE id = ?").get(approveMatch[1]);
          if (!draft) throw new HttpError(404, "draft_not_found");
          const prospect = findProspect(db, draft.prospect_id);
          ensureDraftEligible(prospect);
          const approvedAt = draft.approved_at || now();
          db.prepare("UPDATE drafts SET approved_at = ? WHERE id = ?")
            .run(approvedAt, draft.id);
          db.prepare("UPDATE prospects SET outreach_status = 'approved', updated_at = ? WHERE id = ?")
            .run(approvedAt, prospect.id);
          addActivity(db, prospect.id, "draft_manually_approved");
          sendJson(response, 200, { draft: { id: draft.id, approved_at: approvedAt } });
          return;
        }

        const prospectMatch = url.pathname.match(/^\/api\/prospects\/([0-9a-f-]+)$/i);
        if (method === "PATCH" && prospectMatch) {
          const id = prospectMatch[1];
          findProspect(db, id);
          const input = await readJson(request);
          const allowed = new Set([
            "full_name", "organization", "country", "professional_role",
            "public_profile_url", "official_contact_channel", "source_url",
            "research_date", "relevant_interests", "reason_for_outreach",
            "contact_eligibility", "consent_status", "consent_recorded_at",
            "consent_method", "consent_evidence_url", "notes",
            "verify_source", "verify_contact_channel",
          ]);
          if (Object.keys(input).some((key) => !allowed.has(key))) {
            throw new HttpError(400, "unknown_field");
          }
          const updated = withImmediateTransaction(db, () => {
            const existing = findProspect(db, id);
            if (
              input.consent_status === "consented" &&
              existing.consent_status !== "consented" &&
              (
                !Object.hasOwn(input, "consent_recorded_at") ||
                !Object.hasOwn(input, "consent_method")
              )
            ) {
              throw new HttpError(400, "consent_evidence_required");
            }
            const merged = normalizeProspect({ ...existing, ...input }, existing);
            const previousEmail = normalizeEmailAddress(existing.official_contact_channel);
            const nextEmail = normalizeEmailAddress(merged.official_contact_channel);
            const contactChannelChanged = previousEmail || nextEmail
              ? previousEmail !== nextEmail
              : merged.official_contact_channel !== existing.official_contact_channel;
            if (
              existing.outreach_status === "opted_out" &&
              Object.hasOwn(input, "official_contact_channel") &&
              contactChannelChanged
            ) {
              throw new HttpError(409, "opted_out_contact_channel_immutable");
            }
            if (nextEmail && nextEmail !== previousEmail) {
              assertEmailNotSuppressed(db, nextEmail);
            }
            const timestamp = now();
            db.prepare(`
              UPDATE prospects SET
                full_name = ?, organization = ?, country = ?, professional_role = ?,
                public_profile_url = ?, official_contact_channel = ?, source_url = ?,
                research_date = ?, relevant_interests = ?, reason_for_outreach = ?,
                contact_eligibility = ?, consent_status = ?, consent_recorded_at = ?,
                consent_method = ?, consent_evidence_url = ?, outreach_status = ?,
                source_verified_at = ?, contact_channel_verified_at = ?, notes = ?,
                updated_at = ?
              WHERE id = ?
            `).run(
              merged.full_name, merged.organization, merged.country,
              merged.professional_role, merged.public_profile_url,
              merged.official_contact_channel, merged.source_url, merged.research_date,
              merged.relevant_interests, merged.reason_for_outreach,
              merged.contact_eligibility, merged.consent_status,
              merged.consent_recorded_at || null, merged.consent_method || null,
              merged.consent_evidence_url || null, merged.outreach_status,
              merged.source_verified_at, merged.contact_channel_verified_at,
              merged.notes, timestamp, id,
            );
            const changedStatuses = ["contact_eligibility", "consent_status"]
              .filter((field) => existing[field] !== merged[field])
              .map((field) => `${field}: ${existing[field]} -> ${merged[field]}`);
            addActivity(db, id, "prospect_updated", changedStatuses.join("; "));
            if (merged.source_verified_at) addActivity(db, id, "source_verified");
            if (merged.contact_channel_verified_at) addActivity(db, id, "contact_channel_verified");
            return findProspect(db, id);
          });
          sendJson(response, 200, { prospect: updated });
          return;
        }

        throw new HttpError(404, "not_found");
      }

      throw new HttpError(404, "not_found");
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const code = error instanceof HttpError ? error.code : "internal_error";
      if (!response.headersSent) sendJson(response, status, { error: code });
      else response.destroy();
    }
  });

  server.on("close", () => db.close());
  const ready = new Promise((resolveReady, rejectReady) => {
    server.once("listening", () => {
      port = server.address().port;
      resolveReady();
    });
    server.once("error", rejectReady);
  });
  server.listen(listenPort, "127.0.0.1");

  return {
    server,
    ready,
    get port() {
      return port;
    },
    async close() {
      if (!server.listening) return;
      server.closeAllConnections();
      await new Promise((resolveClose, rejectClose) => {
        server.close((error) => (error ? rejectClose(error) : resolveClose()));
      });
    },
  };
}

export function startApp() {
  const dbPath = process.env.OUTREACH_DB_PATH || defaultDatabasePath();
  const requestedPort = Number.parseInt(process.env.OUTREACH_PORT || "8765", 10);
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error("OUTREACH_PORT must be between 0 and 65535.");
  }
  const app = createApp({ dbPath, listenPort: requestedPort });
  app.ready.then(() => {
    process.stdout.write(`Outreach dashboard listening at http://127.0.0.1:${app.port}/\n`);
    process.stdout.write("Private database stored outside the repository.\n");
  }).catch(() => {
    process.stderr.write("Unable to start the local outreach dashboard.\n");
    process.exitCode = 1;
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startApp();
}
