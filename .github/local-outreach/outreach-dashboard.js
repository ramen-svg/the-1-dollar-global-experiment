const metricLabels = {
  total_prospects_researched: "Total researched",
  eligible_prospects: "Eligible prospects",
  drafts_tracked: "Drafts tracked",
  emails_manually_approved: "Manually approved",
  responses_received: "Responses received",
  interested_participants: "Interested participants",
  opt_outs: "Opt-outs",
  confirmed_contributions: "Confirmed contributions",
};

const fieldLabels = {
  organization: "Organization",
  country: "Country",
  professional_role: "Professional role",
  public_profile_url: "Public professional profile",
  official_contact_channel: "Official contact channel",
  source_url: "Research source",
  research_date: "Research date",
  relevant_interests: "Relevant interests",
  reason_for_outreach: "Reason for outreach",
  contact_eligibility: "Contact eligibility",
  consent_status: "Consent status",
  consent_recorded_at: "Consent recorded date",
  consent_method: "Consent method",
  consent_evidence_url: "Consent evidence",
  outreach_status: "Outreach status",
  notes: "Notes",
};

const statusLabels = {
  unknown: "Unknown",
  eligible: "Eligible",
  ineligible: "Ineligible",
  consented: "Consented",
  not_consented: "Not consented",
  withdrawn: "Withdrawn",
  not_contacted: "Not contacted",
  draft_created: "Draft created",
  approved: "Manually approved",
  responded: "Responded",
  interested: "Interested",
  opted_out: "Opted out",
  contribution_confirmed: "Contribution confirmed",
  closed: "Closed",
};

const eventLabels = {
  prospect_created: "Prospect record created",
  prospect_updated: "Prospect record updated",
  opt_out_recorded: "Opt-out recorded",
  opt_out_migrated: "Opt-out suppression imported",
  legacy_consent_unverified: "Legacy consent changed to unknown because evidence was missing",
  response_received: "Response received",
  interested: "Interest recorded",
  contribution_confirmed: "Confirmed contribution recorded",
  draft_created: "Gmail draft created",
  draft_tracked: "Existing Gmail draft tracked",
  draft_manually_approved: "Draft manually approved",
};

let csrfToken = "";
let prospects = [];
let currentProspectId = "";
let toastTimer;

const $ = (selector, root = document) => root.querySelector(selector);
const make = (tag, className = "") => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
};

function showToast(message, isError = false) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 4200);
}

function readableError(code) {
  const messages = {
    invalid_contact_eligibility: "Choose a valid contact-eligibility status.",
    invalid_consent_status: "Choose a valid consent status.",
    consent_evidence_required: "To mark consent as given, enter how it was explicitly given and the date it was recorded.",
    email_opted_out: "This email address is permanently suppressed and cannot be added or assigned to another prospect.",
    opted_out_contact_channel_immutable: "The contact channel on an opted-out prospect cannot be changed.",
    opt_out_email_required: "Record an opt-out only when the prospect's official contact channel is an email address.",
    invalid_outreach_status: "Choose a valid outreach status.",
    prospect_limit_reached: "The 1,000-record limit has been reached.",
    prospect_not_eligible_for_draft: "Drafts require verified source and official channel, eligible status, and explicit consent.",
    gmail_email_required: "A Gmail draft requires a verified email address, not only a contact-page URL.",
    prospect_opted_out: "This prospect opted out. Further draft actions are blocked.",
    draft_integration_unavailable: "No draft was created. The Composio adapter is not configured or verified.",
    draft_already_tracked: "That Gmail draft ID is already tracked.",
    contribution_evidence_required: "Add an evidence URL before recording a confirmed contribution.",
    invalid_origin: "This request was blocked because its origin is not local.",
    invalid_csrf_token: "This request failed local session validation. Refresh the page and retry.",
  };
  return messages[code] || `Request failed (${code || "unknown error"}). No email was sent.`;
}

async function api(url, options = {}) {
  const method = options.method || "GET";
  const headers = { Accept: "application/json" };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = csrfToken;
  }
  const response = await fetch(url, {
    ...options,
    method,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The local dashboard returned an unreadable response.");
  }
  if (!response.ok) throw new Error(readableError(result.error));
  return result;
}

async function refreshDashboard() {
  const [summary, records] = await Promise.all([
    api("/api/summary"),
    api("/api/prospects"),
  ]);
  for (const [key, label] of Object.entries(metricLabels)) {
    const element = document.querySelector(`[data-metric="${key}"]`);
    element.textContent = Number.isInteger(summary[key]) ? String(summary[key]) : "0";
    element.setAttribute("aria-label", `${label}: ${element.textContent}`);
  }
  prospects = records.prospects;
  renderProspects();
}

function renderProspects() {
  const tbody = $("#prospectRows");
  const query = $("#searchInput").value.trim().toLocaleLowerCase();
  const visible = prospects.filter((record) =>
    `${record.full_name} ${record.organization} ${record.country}`
      .toLocaleLowerCase()
      .includes(query),
  );
  $("#recordCount").textContent = query
    ? `${visible.length} of ${prospects.length} records`
    : `${prospects.length} ${prospects.length === 1 ? "record" : "records"}`;
  tbody.replaceChildren();
  if (visible.length === 0) {
    const row = make("tr");
    row.className = "empty-row";
    const cell = make("td", "empty");
    cell.colSpan = 6;
    if (prospects.length) {
      cell.textContent = "No records match this search.";
    } else {
      const emptyState = make("div", "empty-state");
      const index = make("span", "empty-state-index");
      index.textContent = "01";
      const copy = make("div");
      const title = make("strong");
      title.textContent = "No prospect records yet";
      const description = make("p");
      description.textContent = "When research is verified, use Add prospect above to begin. No sample records are included.";
      copy.append(title, description);
      emptyState.append(index, copy);
      cell.append(emptyState);
    }
    row.append(cell);
    tbody.append(row);
    return;
  }
  for (const record of visible) {
    const row = make("tr");
    row.dataset.id = record.id;
    row.tabIndex = 0;
    row.setAttribute("aria-label", `Open prospect record for ${record.full_name}`);
    const person = make("td");
    const name = make("span", "prospect-name");
    name.textContent = record.full_name;
    person.append(name);
    if (record.professional_role) {
      const role = make("span", "secondary-text");
      role.textContent = record.professional_role;
      person.append(role);
    }
    const org = make("td");
    org.textContent = [record.organization, record.country].filter(Boolean).join(" · ") || "—";
    const eligibility = make("td");
    eligibility.append(statusPill(record.contact_eligibility));
    const consent = make("td");
    consent.append(statusPill(record.consent_status));
    const outreach = make("td");
    outreach.append(statusPill(record.outreach_status));
    const research = make("td");
    research.textContent = record.source_verified_at && record.research_date
      ? `Verified · ${record.research_date}`
      : record.research_date || "Not researched";
    row.append(person, org, eligibility, consent, outreach, research);
    tbody.append(row);
  }
}

function statusPill(status) {
  const pill = make("span", `status status-${status}`);
  pill.textContent = statusLabels[status] || "Unknown";
  return pill;
}

function fillProspectForm(record = null) {
  const form = $("#prospectForm");
  form.reset();
  form.dataset.id = record?.id || "";
  $("#prospectDialogTitle").textContent = record ? "Edit prospect" : "Add prospect";
  for (const [key, value] of Object.entries(record || {})) {
    const field = form.elements.namedItem(key);
    if (field && field.type !== "checkbox") field.value = value ?? "";
  }
  form.elements.namedItem("verify_source").checked = Boolean(record?.source_verified_at);
  form.elements.namedItem("verify_contact_channel").checked = Boolean(record?.contact_channel_verified_at);
  form.dataset.lastConsentStatus = record?.consent_status || "unknown";
  updateConsentRequirements();
}

function updateConsentRequirements() {
  const form = $("#prospectForm");
  const consentSelect = form.elements.namedItem("consent_status");
  const consented = consentSelect.value === "consented";
  if (consented && form.dataset.lastConsentStatus !== "consented") {
    form.elements.namedItem("consent_recorded_at").value = "";
    form.elements.namedItem("consent_method").value = "";
    form.elements.namedItem("consent_evidence_url").value = "";
  }
  form.dataset.lastConsentStatus = consentSelect.value;
  for (const name of ["consent_recorded_at", "consent_method"]) {
    form.elements.namedItem(name).required = consented;
  }
}

function formRecord(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  data.verify_source = form.elements.namedItem("verify_source").checked;
  data.verify_contact_channel = form.elements.namedItem("verify_contact_channel").checked;
  return data;
}

function addDetailField(container, label, value, wide = false, link = false) {
  const field = make("div", `detail-field${wide ? " wide" : ""}`);
  const term = make("dt");
  term.textContent = label;
  const description = make("dd");
  if (link && value) {
    const anchor = make("a");
    anchor.href = value;
    anchor.target = "_blank";
    anchor.rel = "noreferrer";
    anchor.textContent = value;
    description.append(anchor);
  } else {
    description.textContent = value || "—";
  }
  field.append(term, description);
  container.append(field);
}

function actionButton(label, action, className = "button button-secondary") {
  const button = make("button", className);
  button.type = "button";
  button.textContent = label;
  button.dataset.action = action;
  return button;
}

async function openDetails(id) {
  const result = await api(`/api/prospects/${encodeURIComponent(id)}`);
  const { prospect, activity, drafts } = result;
  currentProspectId = prospect.id;
  $("#detailName").textContent = prospect.full_name;
  const content = $("#detailContent");
  content.replaceChildren();

  const grid = make("dl", "detail-grid");
  for (const [key, label] of Object.entries(fieldLabels)) {
    const link = key === "public_profile_url" || key === "source_url" || key === "consent_evidence_url";
    addDetailField(grid, label, statusLabels[prospect[key]] || prospect[key], key === "notes" || key === "relevant_interests" || key === "reason_for_outreach", link);
  }
  addDetailField(grid, "Source verification", prospect.source_verified_at ? `Verified ${prospect.source_verified_at}` : "Not verified");
  addDetailField(grid, "Contact-channel verification", prospect.contact_channel_verified_at ? `Verified ${prospect.contact_channel_verified_at}` : "Not verified");
  content.append(grid);

  const actions = make("div", "detail-actions");
  actions.append(actionButton("Edit record", "edit"));
  if (prospect.outreach_status !== "opted_out") {
    actions.append(actionButton("Compose individual draft", "draft", "button button-primary"));
    actions.append(actionButton("Track existing Gmail draft", "track-draft"));
    actions.append(actionButton("Record activity", "activity"));
    actions.append(actionButton("Record opt-out", "opt-out", "button button-danger"));
  }
  content.append(actions);

  const draftHeading = make("h3", "subheading");
  draftHeading.textContent = "Gmail drafts";
  content.append(draftHeading);
  const draftList = make("ul", "draft-list");
  if (!drafts.length) {
    const item = make("li", "draft-item");
    item.textContent = "No Gmail draft records.";
    draftList.append(item);
  }
  for (const draft of drafts) {
    const item = make("li", "draft-item");
    const heading = make("strong");
    heading.textContent = "Gmail draft ID: ";
    item.append(heading, document.createTextNode(draft.gmail_draft_id));
    const created = make("small");
    created.textContent = `Tracked ${formatDate(draft.created_at)}${draft.approved_at ? ` · manually approved ${formatDate(draft.approved_at)}` : ""}`;
    item.append(created);
    if (!draft.approved_at && prospect.outreach_status !== "opted_out") {
      item.append(actionButton("Mark manually approved", `approve:${draft.id}`));
    }
    draftList.append(item);
  }
  content.append(draftList);

  const activityHeading = make("h3", "subheading");
  activityHeading.textContent = "Activity history";
  content.append(activityHeading);
  const activityList = make("ul", "activity-list");
  if (!activity.length) {
    const item = make("li", "activity-item");
    item.textContent = "No activity recorded.";
    activityList.append(item);
  }
  for (const event of activity) {
    const item = make("li", "activity-item");
    item.textContent = eventLabels[event.event_type] || "Activity recorded";
    if (event.details) item.append(document.createTextNode(` — ${event.details}`));
    if (event.evidence_url) item.append(document.createTextNode(` · Evidence: ${event.evidence_url}`));
    const time = make("time");
    time.dateTime = event.created_at;
    time.textContent = formatDate(event.created_at);
    item.append(time);
    activityList.append(item);
  }
  content.append(activityList);
  $("#detailDialog").showModal();
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function createDraftText(prospect) {
  const greeting = prospect.full_name ? `Hello ${prospect.full_name},` : "Hello,";
  const reason = prospect.reason_for_outreach
    ? `I'm reaching out because ${prospect.reason_for_outreach}`
    : "I'm reaching out to ask for your perspective on an early-stage idea";
  const interests = prospect.relevant_interests
    ? ` Your published interests in ${prospect.relevant_interests} are relevant to the question we're exploring.`
    : "";
  const source = prospect.source_url
    ? `\n\nThe public source I reviewed: ${prospect.source_url}`
    : "";
  return {
    subject: "A question about a small global experiment",
    body: `${greeting}\n\nI'm working on The $1 Global Experiment, an early-stage concept exploring whether small voluntary contributions could support transparent collective action. ${reason}.${interests}\n\nNo money is being requested or accepted at this stage. Would you be open to sharing your perspective? If you prefer not to hear from us, let me know and I will record your opt-out.${source}\n\nBest,\n[Your name]`,
  };
}

function openDraftComposer(prospect) {
  const form = $("#draftForm");
  const draft = createDraftText(prospect);
  form.elements.namedItem("subject").value = draft.subject;
  form.elements.namedItem("body").value = draft.body;
  form.dataset.id = prospect.id;
  $("#draftDialog").showModal();
}

function openActivityForm(prospect) {
  const form = $("#activityForm");
  form.reset();
  form.dataset.id = prospect.id;
  $("#activityDialog").showModal();
}

function requireRecord(id) {
  const record = prospects.find((item) => item.id === id);
  if (!record) throw new Error("The selected prospect is no longer available.");
  return record;
}

document.addEventListener("click", async (event) => {
  const closeButton = event.target.closest("[data-close]");
  if (closeButton) {
    document.getElementById(closeButton.dataset.close).close();
    return;
  }
  const row = event.target.closest("tr[data-id]");
  if (row) {
    try {
      await openDetails(row.dataset.id);
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }
  const actionButtonElement = event.target.closest("[data-action]");
  if (!actionButtonElement) return;
  const action = actionButtonElement.dataset.action;
  if (action === "edit") {
    const record = requireRecord(currentProspectId);
    $("#detailDialog").close();
    fillProspectForm(record);
    $("#prospectDialog").showModal();
    return;
  }
  if (action === "draft") {
    const record = requireRecord(currentProspectId);
    if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(record.official_contact_channel)) {
      showToast("A Gmail draft requires a verified email address, not only a contact-page URL.", true);
      return;
    }
    if (!record.source_verified_at || !record.contact_channel_verified_at ||
        record.contact_eligibility !== "eligible" || record.consent_status !== "consented" ||
        record.outreach_status === "opted_out") {
      showToast("Drafts require verified source and channel, eligible status, explicit consent, and no opt-out.", true);
      return;
    }
    openDraftComposer(record);
    return;
  }
  if (action === "activity") {
    openActivityForm(requireRecord(currentProspectId));
    return;
  }
  if (action === "track-draft") {
    const gmailDraftId = window.prompt("Enter the ID of an existing Gmail draft that you have verified. This app cannot check Gmail.");
    if (!gmailDraftId) return;
    try {
      await api(`/api/prospects/${encodeURIComponent(currentProspectId)}/drafts/track`, {
        method: "POST",
        body: JSON.stringify({ gmail_draft_id: gmailDraftId.trim() }),
      });
      await refreshDashboard();
      await openDetails(currentProspectId);
      showToast("Existing draft ID recorded. No email was sent.");
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }
  if (action === "opt-out") {
    if (!window.confirm("Record an opt-out? This suppression is permanent in this dashboard.")) return;
    try {
      await api(`/api/prospects/${encodeURIComponent(currentProspectId)}/opt-out`, {
        method: "POST",
        body: "{}",
      });
      await refreshDashboard();
      await openDetails(currentProspectId);
      showToast("Opt-out recorded. Future draft actions are blocked.");
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }
  if (action.startsWith("approve:")) {
    try {
      const draftId = action.slice("approve:".length);
      await api(`/api/drafts/${encodeURIComponent(draftId)}/approve`, {
        method: "POST",
        body: "{}",
      });
      await refreshDashboard();
      await openDetails(currentProspectId);
      showToast("Manual approval recorded. No email was sent.");
    } catch (error) {
      showToast(error.message, true);
    }
  }
});

$("#addProspectButton").addEventListener("click", () => {
  fillProspectForm();
  $("#prospectDialog").showModal();
});

function updateActiveNavigation() {
  const activeHash = window.location.hash || "#overview";
  for (const link of document.querySelectorAll(".primary-nav a[href^='#']")) {
    const active = link.hash === activeHash;
    link.classList.toggle("is-active", active);
    if (active) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}

document.querySelector(".primary-nav").addEventListener("click", updateActiveNavigation);
window.addEventListener("hashchange", updateActiveNavigation);
updateActiveNavigation();

$("#searchInput").addEventListener("input", renderProspects);
$("#prospectForm").elements.namedItem("consent_status").addEventListener("change", updateConsentRequirements);

$("#prospectForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const id = form.dataset.id;
  try {
    const result = await api(id ? `/api/prospects/${encodeURIComponent(id)}` : "/api/prospects", {
      method: id ? "PATCH" : "POST",
      body: JSON.stringify(formRecord(form)),
    });
    form.closest("dialog").close();
    await refreshDashboard();
    showToast(id ? "Prospect record updated." : "Prospect record added.");
    if (id) await openDetails(result.prospect.id);
  } catch (error) {
    showToast(error.message, true);
  }
});

$("#activityForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form).entries());
  try {
    await api(`/api/prospects/${encodeURIComponent(form.dataset.id)}/activity`, {
      method: "POST",
      body: JSON.stringify(data),
    });
    form.closest("dialog").close();
    await refreshDashboard();
    await openDetails(form.dataset.id);
    showToast("Activity recorded.");
  } catch (error) {
    showToast(error.message, true);
  }
});

$("#draftForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = Object.fromEntries(new FormData(form).entries());
  try {
    await api(`/api/prospects/${encodeURIComponent(form.dataset.id)}/drafts`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    form.closest("dialog").close();
    await refreshDashboard();
    await openDetails(form.dataset.id);
    showToast("Individual Gmail draft created.");
  } catch (error) {
    showToast(error.message, true);
  }
});

async function start() {
  try {
    const session = await api("/api/session");
    csrfToken = session.csrfToken;
    await refreshDashboard();
  } catch {
    showToast("Unable to load private records from the local dashboard.", true);
    $("#prospectRows").replaceChildren();
    const row = make("tr");
    row.className = "empty-row";
    const cell = make("td", "empty");
    cell.colSpan = 6;
    cell.textContent = "Local dashboard unavailable.";
    row.append(cell);
    $("#prospectRows").append(row);
    $("#recordCount").textContent = "Unavailable";
  }
}

start();
