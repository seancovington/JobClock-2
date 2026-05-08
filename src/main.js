import { ADMIN_PASSCODE, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config.js?v=5";

const STORAGE_KEY = "jobclock.v2";
const APP_VERSION = "v31";
const nowIso = () => new Date().toISOString();
const uid = () => {
  if (crypto.randomUUID) return crypto.randomUUID();

  const bytes = new Uint8Array(16);
  if (crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }

  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
const hasSupabaseConfig = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

const seedData = {
  activeUserId: "worker-maya",
  users: [
    { id: "worker-maya", name: "Maya", role: "worker" },
    { id: "worker-eli", name: "Eli", role: "worker" },
    { id: "admin-sean", name: "Sean", role: "admin" },
    { id: "admin-wife", name: "Admin 2", role: "admin" },
  ],
  jobs: [
    {
      id: "job-demo",
      title: "Garage shelving install",
      client: "Home project",
      description: "Measure, mount, level, and clean up the storage wall.",
      payRate: 28,
      status: "open",
      assignedTo: "",
      chiefId: "admin-sean",
      openedAt: nowIso(),
      initiatedAt: "",
      closedAt: "",
      createdAt: nowIso(),
    },
    {
      id: "job-demo-2",
      title: "Fence stain prep",
      client: "Backyard",
      description: "Sweep, tape hardware, and set out drop cloths before staining.",
      payRate: 22,
      status: "assigned",
      assignedTo: "worker-eli",
      chiefId: "admin-wife",
      openedAt: nowIso(),
      initiatedAt: "",
      closedAt: "",
      createdAt: nowIso(),
    },
  ],
  sessions: [
    {
      id: "session-demo-1",
      jobId: "job-demo",
      userId: "worker-maya",
      start: new Date(Date.now() - 1000 * 60 * 92).toISOString(),
      end: new Date(Date.now() - 1000 * 60 * 28).toISOString(),
      note: "Cut shelves and marked studs.",
    },
  ],
};

let state = migrateState(loadLocalState());
let store = createLocalStore();
let syncTimer;

function loadLocalState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("jobclock.v1");
    return saved ? JSON.parse(saved) : seedData;
  } catch {
    return seedData;
  }
}

function migrateState(saved) {
  const hasUsers = Array.isArray(saved.users);
  const hasJobs = Array.isArray(saved.jobs);
  const hasSessions = Array.isArray(saved.sessions);

  return {
    ...seedData,
    ...saved,
    activeUserId: saved.activeUserId ?? seedData.activeUserId,
    users: hasUsers ? saved.users : seedData.users,
    jobs: (hasJobs ? saved.jobs : seedData.jobs).map((job) => ({
      ...job,
      payRate: Number(job.payRate ?? job.pay_rate ?? 0),
      status: job.status ?? "open",
      assignedTo: job.assignedTo ?? job.assigned_to ?? "",
      chiefId: job.chiefId ?? job.chief_id ?? "",
      openedAt: job.openedAt ?? job.opened_at ?? job.createdAt ?? job.created_at ?? nowIso(),
      initiatedAt: job.initiatedAt ?? job.initiated_at ?? "",
      closedAt: job.closedAt ?? job.closed_at ?? "",
      createdAt: job.createdAt ?? job.created_at ?? nowIso(),
    })),
    sessions: (hasSessions ? saved.sessions : seedData.sessions).map((session) => ({
      ...session,
      jobId: session.jobId ?? session.job_id,
      userId: session.userId ?? session.user_id,
      start: session.start ?? session.started_at,
      end: session.end ?? session.ended_at ?? null,
      note: session.note ?? "",
    })),
  };
}

function saveLocalState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

async function initializeStore() {
  if (!hasSupabaseConfig) {
    render();
    return;
  }

  try {
    store = createSupabaseStore();
    await refreshFromStore();
    syncTimer = setInterval(refreshFromStore, 15000);
  } catch (error) {
    console.warn("Supabase unavailable, using local storage instead.", error);
    store = createLocalStore();
    render();
  }
}

function createLocalStore() {
  return {
    mode: "Local demo",
    async load() {
      return migrateState(loadLocalState());
    },
    async save(nextState) {
      state = migrateState(nextState);
      saveLocalState();
      return state;
    },
  };
}

function createSupabaseStore() {
  let supportsChiefColumn = true;
  let supportsLifecycleColumns = true;

  return {
    mode: "Shared Supabase",
    async load() {
      const baseJobColumns = "id,title,client,description,pay_rate,status,assigned_to,created_at";
      const chiefColumn = supportsChiefColumn ? ",chief_id" : "";
      const lifecycleColumns = supportsLifecycleColumns ? ",opened_at,initiated_at,closed_at" : "";
      const jobSelect = `select=${baseJobColumns}${chiefColumn}${lifecycleColumns}&order=created_at.desc`;

      const [users, jobs, sessions] = await Promise.all([
        supabaseRequest("profiles", "select=id,name,role&order=name.asc"),
        supabaseRequest("jobs", jobSelect).catch((error) => {
          const message = String(error.message);
          if (message.includes("chief_id")) {
            supportsChiefColumn = false;
            return this.load().then((loaded) => loaded.jobs.map((job) => toDbJob(job)));
          }
          if (message.includes("opened_at") || message.includes("initiated_at") || message.includes("closed_at")) {
            supportsLifecycleColumns = false;
            return this.load().then((loaded) => loaded.jobs.map((job) => toDbJob(job)));
          }
          throw error;
        }),
        supabaseRequest("time_sessions", "select=id,job_id,user_id,started_at,ended_at,note&order=started_at.desc"),
      ]);

      const nextState = {
        activeUserId: state.activeUserId || localStorage.getItem("jobclock.activeUserId") || users?.[0]?.id || "",
        users: users.map(toAppUser),
        jobs: jobs.map(toAppJob),
        sessions: sessions.map(toAppSession),
      };

      return migrateState(nextState);
    },
    async save(nextState) {
      const jobRows = nextState.jobs.map(toDbJob);
      await Promise.all([
        upsertRows("profiles", nextState.users.map(toDbUser)),
        upsertRows("jobs", trimUnsupportedJobColumns(jobRows, supportsChiefColumn, supportsLifecycleColumns)).catch((error) => {
          const message = String(error.message);
          if (message.includes("chief_id")) {
            supportsChiefColumn = false;
            return upsertRows("jobs", trimUnsupportedJobColumns(jobRows, supportsChiefColumn, supportsLifecycleColumns));
          }
          if (message.includes("opened_at") || message.includes("initiated_at") || message.includes("closed_at")) {
            supportsLifecycleColumns = false;
            return upsertRows("jobs", trimUnsupportedJobColumns(jobRows, supportsChiefColumn, supportsLifecycleColumns));
          }
          throw error;
        }),
        upsertRows("time_sessions", nextState.sessions.map(toDbSession)),
      ]);
      localStorage.setItem("jobclock.activeUserId", nextState.activeUserId);
      return this.load();
    },
    async saveJob(job) {
      await saveJobRow(job, supportsChiefColumn, supportsLifecycleColumns, {
        onChiefUnsupported: () => {
          supportsChiefColumn = false;
        },
        onLifecycleUnsupported: () => {
          supportsLifecycleColumns = false;
        },
      });
      return this.load();
    },
    async deleteSession(sessionId) {
      await deleteRows("time_sessions", `id=eq.${encodeURIComponent(sessionId)}`);
      return this.load();
    },
  };
}

async function saveJobRow(job, supportsChiefColumn, supportsLifecycleColumns, callbacks = {}) {
  const row = toDbJob(job);
  try {
    await upsertRows("jobs", trimUnsupportedJobColumns([row], supportsChiefColumn, supportsLifecycleColumns));
  } catch (error) {
    const message = String(error.message);
    if (message.includes("chief_id")) {
      callbacks.onChiefUnsupported?.();
      await upsertRows("jobs", trimUnsupportedJobColumns([row], false, supportsLifecycleColumns));
      return;
    }
    if (message.includes("opened_at") || message.includes("initiated_at") || message.includes("closed_at")) {
      callbacks.onLifecycleUnsupported?.();
      await upsertRows("jobs", trimUnsupportedJobColumns([row], supportsChiefColumn, false));
      return;
    }
    throw error;
  }
}

async function supabaseRequest(table, query = "", options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query ? `?${query}` : ""}`, {
    ...options,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(`${table} request failed: ${response.status} ${details}`);
  }

  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function upsertRows(table, rows) {
  if (!rows.length) return;
  await supabaseRequest(table, "", {
    method: "POST",
    headers: {
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify(rows),
  });
}

async function deleteRows(table, filter) {
  const deletedRows = await supabaseRequest(table, filter, {
    method: "DELETE",
    headers: {
      Prefer: "return=representation",
    },
  });
  if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
    throw new Error(`${table} delete did not remove a row`);
  }
}

function toAppUser(user) {
  return { id: user.id, name: user.name, role: user.role };
}

function toDbUser(user) {
  return { id: user.id, name: user.name, role: user.role };
}

function toAppJob(job) {
  return {
    id: job.id,
    title: job.title,
    client: job.client,
    description: job.description,
    payRate: Number(job.pay_rate || 0),
    status: job.status,
    assignedTo: job.assigned_to ?? "",
    chiefId: job.chief_id ?? "",
    openedAt: job.opened_at ?? job.created_at,
    initiatedAt: job.initiated_at ?? "",
    closedAt: job.closed_at ?? "",
    createdAt: job.created_at,
  };
}

function toDbJob(job) {
  const row = {
    id: job.id,
    title: job.title,
    client: job.client,
    description: job.description,
    pay_rate: Number(job.payRate || 0),
    status: job.status,
    assigned_to: job.assignedTo || null,
    opened_at: job.openedAt || job.createdAt,
    initiated_at: job.initiatedAt || null,
    closed_at: job.closedAt || null,
    created_at: job.createdAt,
  };
  if (job.chiefId) row.chief_id = job.chiefId;
  return row;
}

function withoutChiefId(row) {
  const { chief_id, ...rest } = row;
  return rest;
}

function withoutLifecycleDates(row) {
  const { opened_at, initiated_at, closed_at, ...rest } = row;
  return rest;
}

function trimUnsupportedJobColumns(rows, supportsChiefColumn, supportsLifecycleColumns) {
  return rows.map((row) => {
    let next = row;
    if (!supportsChiefColumn) next = withoutChiefId(next);
    if (!supportsLifecycleColumns) next = withoutLifecycleDates(next);
    return next;
  });
}

function toAppSession(session) {
  return {
    id: session.id,
    jobId: session.job_id,
    userId: session.user_id,
    start: session.started_at,
    end: session.ended_at,
    note: session.note ?? "",
  };
}

function toDbSession(session) {
  return {
    id: session.id,
    job_id: session.jobId,
    user_id: session.userId,
    started_at: session.start,
    ended_at: session.end,
    note: session.note ?? "",
  };
}

async function commit(updater) {
  const nextState = migrateState(updater(structuredClone(state)));
  state = nextState;
  render();

  try {
    state = await store.save(state);
  } catch (error) {
    console.error(error);
    showSyncMessage("Could not save shared data. Your local copy stayed unchanged.");
  }
  render();
}

async function commitJobCreate(newJob) {
  state = migrateState({ ...state, jobs: [newJob, ...state.jobs] });
  render();

  try {
    if (typeof store.saveJob === "function") {
      state = await store.saveJob(newJob);
    } else {
      state = await store.save(state);
    }
    showSyncMessage(newJob.assignedTo ? "Job saved to My jobs." : "Job saved to Available jobs.");
    document.querySelector("#jobs")?.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    console.error(error);
    state = await store.load();
    showSyncMessage("Could not save the job. Supabase rejected the row.");
  }
  render();
}

async function removeSession(sessionId) {
  const session = state.sessions.find((item) => item.id === sessionId);
  if (!session) return;

  state = migrateState({
    ...state,
    sessions: state.sessions.filter((item) => item.id !== sessionId),
  });
  render();

  try {
    if (typeof store.deleteSession === "function") {
      state = await store.deleteSession(sessionId);
    } else {
      state = await store.save(state);
    }
    showSyncMessage("Time entry removed.");
  } catch (error) {
    console.error(error);
    state = await store.load();
    showSyncMessage("Could not remove that time entry.");
  }
  render();
}

async function refreshFromStore() {
  if (document.activeElement?.matches("input, textarea, select")) return;

  try {
    state = await store.load();
    render();
  } catch (error) {
    console.error(error);
    showSyncMessage("Could not refresh shared data.");
  }
}

function showSyncMessage(message = "") {
  document.querySelector("#sync-message").textContent = message;
}

function minutesBetween(start, end = nowIso()) {
  return Math.max(0, Math.round((new Date(end) - new Date(start)) / 60000));
}

function money(amount) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount);
}

function parsePayRate(value) {
  const match = String(value).replaceAll(",", "").match(/\d+(\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

function duration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return `${h}h ${m.toString().padStart(2, "0")}m`;
}

function dateTime(value) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function localDateTimeInputValue(date = new Date()) {
  const offsetMs = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function isoFromLocalDateTimeInput(value) {
  return value ? new Date(value).toISOString() : "";
}

function shortDate(value) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function activeUser() {
  return state.users.find((user) => user.id === state.activeUserId) ?? state.users[0];
}

function isAdminUnlocked() {
  return sessionStorage.getItem("jobclock.adminUnlocked") === "true";
}

function requireAdminUnlock() {
  if (isAdminUnlocked()) return true;
  if (!ADMIN_PASSCODE || ADMIN_PASSCODE === "change-this") {
    showSyncMessage("Set ADMIN_PASSCODE in src/config.js before using admin mode.");
    return false;
  }

  const entered = window.prompt("Admin passcode");
  if (entered === ADMIN_PASSCODE) {
    sessionStorage.setItem("jobclock.adminUnlocked", "true");
    return true;
  }

  showSyncMessage("Admin passcode was not accepted.");
  return false;
}

function isActiveAdminUnlocked() {
  return activeUser()?.role === "admin" && isAdminUnlocked();
}

function setActiveUser(userId) {
  const targetUser = state.users.find((user) => user.id === userId);
  if (targetUser?.role === "admin" && !requireAdminUnlock()) {
    render();
    return;
  }

  state = { ...state, activeUserId: userId };
  localStorage.setItem("jobclock.activeUserId", userId);
  saveLocalState();
  render();
}

function activeSession() {
  const user = activeUser();
  return state.sessions.find((session) => !session.end && session.userId === user.id);
}

function workers() {
  return state.users.filter((user) => user.role === "worker");
}

function admins() {
  return state.users.filter((user) => user.role === "admin");
}

function userName(userId) {
  return state.users.find((user) => user.id === userId)?.name ?? "Unassigned";
}

function canWorkJob(job, user) {
  return isActiveAdminUnlocked() || !job.assignedTo || job.assignedTo === user.id;
}

function statsFor(job) {
  const sessions = state.sessions.filter((session) => session.jobId === job.id);
  const totalMinutes = sessions.reduce((sum, session) => sum + minutesBetween(session.start, session.end ?? nowIso()), 0);
  return {
    sessions,
    totalMinutes,
    earned: (totalMinutes / 60) * Number(job.payRate || 0),
    running: sessions.some((session) => !session.end),
  };
}

function totalsByWorker() {
  const totals = new Map(
    workers().map((worker) => [
      worker.id,
      {
        id: worker.id,
        name: worker.name,
        minutes: 0,
        earned: 0,
        running: 0,
      },
    ])
  );

  state.sessions.forEach((session) => {
    const user = state.users.find((profile) => profile.id === session.userId);
    const job = state.jobs.find((item) => item.id === session.jobId);
    if (!user || user.role !== "worker") return;

    if (!totals.has(user.id)) {
      totals.set(user.id, { id: user.id, name: user.name, minutes: 0, earned: 0, running: 0 });
    }

    const minutes = minutesBetween(session.start, session.end ?? nowIso());
    const workerTotal = totals.get(user.id);
    workerTotal.minutes += minutes;
    workerTotal.earned += (minutes / 60) * Number(job?.payRate || 0);
    workerTotal.running += session.end ? 0 : 1;
  });

  return [...totals.values()].sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name));
}

function render() {
  renderMode();
  renderStatus();
  renderUsers();
  renderNewUserRoleOptions();
  renderChiefOptions();
  renderAssigneeOptions();
  renderSummary();
  renderJobs();
  renderAdmin();
  if (store.mode === "Local demo") saveLocalState();
}

function renderMode() {
  const user = activeUser();
  const panel = document.querySelector("#mode-panel");
  const adminUnlocked = isActiveAdminUnlocked();
  document.body.dataset.mode = adminUnlocked ? "admin" : "worker";

  if (adminUnlocked) {
    const running = state.sessions.filter((session) => !session.end);
    const completedToday = state.sessions.filter(
      (session) => session.end && new Date(session.end).toDateString() === new Date().toDateString()
    );
    panel.className = "mode-panel admin-mode";
    panel.innerHTML = `<div>
        <p class="mode-kicker">Admin mode</p>
        <h2>Supervising ${workers().length} workers</h2>
        <p>${running.length} running now - ${completedToday.length} completed time entries today</p>
      </div>
      <a class="mode-link" href="#admin-panel">Review log</a>`;
    return;
  }

  const session = activeSession();
  const job = session ? state.jobs.find((item) => item.id === session.jobId) : null;
  const workerTotal = totalsByWorker().find((worker) => worker.id === user.id);

  if (session && job) {
    const minutes = minutesBetween(session.start);
    const earned = (minutes / 60) * Number(job.payRate || 0);
    panel.className = "mode-panel worker-mode is-active";
    panel.innerHTML = `<div>
        <p class="mode-kicker">Worker mode</p>
        <h2>${escapeHtml(job.title)}</h2>
        <p>Clocked in for ${duration(minutes)} - ${money(earned)} earned this session</p>
      </div>
      <button class="danger-button focus-action" data-clock-out="${escapeHtml(session.id)}" type="button">Clock out</button>`;
    return;
  }

  const nextJob =
    state.jobs.find((item) => item.status !== "done" && item.assignedTo === user.id) ??
    state.jobs.find((item) => item.status !== "done" && !item.assignedTo);

  panel.className = "mode-panel worker-mode";
  panel.innerHTML = `<div>
      <p class="mode-kicker">Worker mode</p>
      <h2>${escapeHtml(user.name)}</h2>
      <p>${duration(workerTotal?.minutes ?? 0)} logged - ${money(workerTotal?.earned ?? 0)} earned</p>
    </div>
    ${
      nextJob
        ? `<button class="secondary-button focus-action" data-clock-in="${escapeHtml(nextJob.id)}" type="button">Clock in: ${escapeHtml(nextJob.title)}</button>`
        : `<a class="mode-link" href="#job-form">Post a job</a>`
    }`;
}

function renderStatus() {
  document.querySelector("#data-mode").textContent = store.mode;
  document.querySelector("#sync-message").textContent = hasSupabaseConfig
    ? APP_VERSION
    : `${APP_VERSION} - Add Supabase config to sync this job bank across devices.`;
}

function renderUsers() {
  const picker = document.querySelector("#active-user");
  picker.innerHTML = state.users
    .map(
      (user) =>
        `<option value="${escapeHtml(user.id)}" ${user.id === state.activeUserId ? "selected" : ""}>${escapeHtml(
          user.name
        )} - ${escapeHtml(user.role)}</option>`
    )
    .join("");
}

function renderNewUserRoleOptions() {
  const rolePicker = document.querySelector("#new-user-role");
  const selectedRole = rolePicker.value;
  rolePicker.innerHTML =
    `<option value="worker">Worker</option>` +
    (isActiveAdminUnlocked() ? `<option value="admin">Admin</option>` : "");
  rolePicker.value = isActiveAdminUnlocked() && selectedRole === "admin" ? "admin" : "worker";
}

function renderAssigneeOptions() {
  const assignee = document.querySelector("#job-assignee");
  assignee.innerHTML =
    `<option value="">Anyone can claim</option>` +
    workers()
      .map((user) => `<option value="${escapeHtml(user.id)}">Assign to ${escapeHtml(user.name)}</option>`)
      .join("");
}

function renderChiefOptions() {
  const chief = document.querySelector("#job-chief");
  const user = activeUser();
  const adminUsers = admins();
  const currentValue = chief.value || (user?.role === "admin" ? user.id : adminUsers[0]?.id ?? "");
  chief.innerHTML = admins()
    .map(
      (admin) =>
        `<option value="${escapeHtml(admin.id)}" ${
          admin.id === currentValue ? "selected" : ""
        }>Chief: ${escapeHtml(admin.name)}</option>`
    )
    .join("");
  if (!chief.value && currentValue) chief.value = currentValue;
}

function renderSummary() {
  const totals = state.jobs.reduce(
    (acc, job) => {
      const stat = statsFor(job);
      acc.minutes += stat.totalMinutes;
      acc.earned += stat.earned;
      acc.running += stat.running ? 1 : 0;
      acc.open += job.status !== "done" && !job.assignedTo && !stat.running ? 1 : 0;
      return acc;
    },
    { minutes: 0, earned: 0, running: 0, open: 0 }
  );
  document.querySelector("#running-jobs").textContent = totals.running;
  document.querySelector("#open-jobs").textContent = totals.open;

  const workerSummary = document.querySelector("#worker-summary");
  workerSummary.innerHTML = totalsByWorker()
    .map(
      (worker) => `<article class="worker-total-card">
        <div>
          <strong>${escapeHtml(worker.name)}</strong>
          <span>${worker.running ? `${worker.running} running` : "Not clocked in"}</span>
        </div>
        <div>
          <strong>${duration(worker.minutes)}</strong>
          <span>${money(worker.earned)}</span>
        </div>
      </article>`
    )
    .join("");
}

function renderJobs() {
  const user = activeUser();
  const adminUnlocked = isActiveAdminUnlocked();
  const jobs = document.querySelector("#jobs");
  const availableBucket = {
    title: "Available jobs",
    empty: "No open jobs are waiting in the bank.",
    jobs: state.jobs.filter((job) => job.status !== "done" && !job.assignedTo),
  };
  const assignedBucket = {
    title: adminUnlocked ? "Assigned and active" : "My jobs",
    empty: adminUnlocked ? "No jobs are assigned right now." : "No jobs are assigned to you yet.",
    jobs: state.jobs.filter((job) =>
      adminUnlocked
        ? job.status !== "done" && Boolean(job.assignedTo)
        : job.status !== "done" && job.assignedTo === user.id
    ),
  };
  const otherWorkersBucket = {
    title: "Assigned to others",
    empty: "",
    jobs:
      adminUnlocked
        ? []
        : state.jobs.filter((job) => job.status !== "done" && job.assignedTo && job.assignedTo !== user.id),
  };
  const completedBucket = {
    title: "Completed",
    empty: "Completed jobs will land here.",
    jobs: state.jobs.filter((job) => job.status === "done"),
  };
  const buckets = adminUnlocked
    ? [availableBucket, assignedBucket, completedBucket]
    : [
        assignedBucket,
        availableBucket,
        otherWorkersBucket,
        completedBucket,
      ];

  jobs.innerHTML = buckets
    .filter((bucket) => bucket.jobs.length || bucket.empty)
    .map(
      (bucket) => `<section class="job-bank-section">
        <div class="bank-heading">
          <h3>${escapeHtml(bucket.title)}</h3>
          <span>${bucket.jobs.length}</span>
        </div>
        ${
          bucket.jobs.length
            ? bucket.jobs.map((job) => renderJobCard(job)).join("")
            : `<p class="empty-state">${escapeHtml(bucket.empty)}</p>`
        }
      </section>`
    )
    .join("");
}

function renderJobCard(job) {
  const currentSession = activeSession();
  const user = activeUser();
  const stat = statsFor(job);
  const runningSession = state.sessions.find((session) => session.jobId === job.id && !session.end);
  const disabled = Boolean(currentSession && currentSession.jobId !== job.id);
  const rate = job.payRate ? `${money(job.payRate)}/hr` : "No rate";
  const assignedText = job.assignedTo ? `Assigned to ${userName(job.assignedTo)}` : "Open to anyone";
  const chiefText = job.chiefId ? `Chief: ${userName(job.chiefId)}` : "Chief: unassigned";
  const canWork = canWorkJob(job, user);
  const statusLabel = runningSession ? "active" : job.status;
  const controls =
    runningSession?.userId === user.id
      ? `<div class="active-controls">
          <input data-note="${runningSession.id}" placeholder="Add a note before clocking out" value="${escapeHtml(
            runningSession.note
          )}" />
          <button class="danger-button" data-clock-out="${runningSession.id}" type="button">Clock out</button>
        </div>`
      : `<div class="button-row">
          ${
            !job.assignedTo && user.role === "worker"
              ? `<button class="ghost-button" data-claim-job="${job.id}" ${
                  disabled || runningSession || job.status === "done" ? "disabled" : ""
                } type="button">Claim</button>`
              : ""
          }
          <button class="secondary-button" data-clock-in="${job.id}" ${
            disabled || runningSession || job.status === "done" || !canWork ? "disabled" : ""
          } type="button">${runningSession ? "In progress" : canWork ? "Clock in" : "Assigned elsewhere"}</button>
        </div>`;
  const defaultEnd = localDateTimeInputValue();
  const defaultStart = localDateTimeInputValue(new Date(Date.now() - 60 * 60000));
  return `<article class="${stat.running ? "job-card running" : "job-card"}">
    <div class="job-card-header">
      <div>
        <h3>${escapeHtml(job.title)}</h3>
        <p>${escapeHtml(job.client)} - ${escapeHtml(assignedText)} - ${escapeHtml(chiefText)}</p>
      </div>
      <div class="job-badges">
        <span class="status-pill">${escapeHtml(statusLabel)}</span>
        <span class="rate-pill">${rate}</span>
      </div>
    </div>
    <p class="description">${escapeHtml(job.description || "No description yet.")}</p>
    <div class="date-row">
      <span>Opened ${escapeHtml(shortDate(job.openedAt))}</span>
      <span>Initiated ${escapeHtml(shortDate(job.initiatedAt))}</span>
      <span>Closed ${escapeHtml(shortDate(job.closedAt))}</span>
    </div>
    <div class="metrics-row">
      <strong>${duration(stat.totalMinutes)}</strong>
      <strong>${money(stat.earned)}</strong>
    </div>
    ${controls}
    ${
      canWork && job.status !== "done"
        ? `<details class="manual-entry">
            <summary>Add past time</summary>
            <form data-manual-time="${job.id}" class="manual-time-form">
              <label>
                <span>Start</span>
                <input name="start" type="datetime-local" value="${defaultStart}" required />
              </label>
              <label>
                <span>End</span>
                <input name="end" type="datetime-local" value="${defaultEnd}" required />
              </label>
              <input name="note" placeholder="Note" />
              <button class="mini-button" type="submit">Add time</button>
            </form>
          </details>`
        : ""
    }
  </article>`;
}

function renderAdmin() {
  const panel = document.querySelector("#admin-panel");
  const user = activeUser();
  if (user.role !== "admin" || !isAdminUnlocked()) {
    panel.className = "admin-panel locked";
    panel.innerHTML = `<div class="section-heading"><span aria-hidden="true">Admin</span><h2>Admin</h2></div>
      <p>Switch to an unlocked admin user to review all work logs and earnings.</p>`;
    return;
  }

  panel.className = "admin-panel";
  const userRows = state.users
    .map(
      (profile) => `<div class="admin-user">
        <input data-user-name="${profile.id}" aria-label="Name for ${escapeHtml(profile.name)}" value="${escapeHtml(profile.name)}" />
        <select data-user-role="${profile.id}" aria-label="Role for ${escapeHtml(profile.name)}">
          <option value="worker" ${profile.role === "worker" ? "selected" : ""}>Worker</option>
          <option value="admin" ${profile.role === "admin" ? "selected" : ""}>Admin</option>
        </select>
      </div>`
    )
    .join("");

  const jobRows = state.jobs
    .map((job) => {
      const stat = statsFor(job);
      return `<div class="admin-job">
        <div>
          <span>${escapeHtml(job.title)}</span>
          <p>${escapeHtml(job.assignedTo ? userName(job.assignedTo) : "Anyone can claim")} - ${escapeHtml(job.status)} - Chief: ${escapeHtml(job.chiefId ? userName(job.chiefId) : "unassigned")}</p>
          <p>Opened ${escapeHtml(shortDate(job.openedAt))} - Initiated ${escapeHtml(shortDate(job.initiatedAt))} - Closed ${escapeHtml(shortDate(job.closedAt))}</p>
        </div>
        <div class="admin-actions">
          <strong>${duration(stat.totalMinutes)} / ${money(stat.earned)}</strong>
          <select data-chief-job="${job.id}" aria-label="Chief for ${escapeHtml(job.title)}">
            <option value="" ${job.chiefId ? "" : "selected"}>No chief</option>
            ${admins()
              .map(
                (admin) =>
                  `<option value="${escapeHtml(admin.id)}" ${
                    admin.id === job.chiefId ? "selected" : ""
                  }>${escapeHtml(admin.name)}</option>`
              )
              .join("")}
          </select>
          <select data-assign-job="${job.id}" aria-label="Assign ${escapeHtml(job.title)}">
            <option value="" ${job.assignedTo ? "" : "selected"}>Anyone</option>
            ${workers()
              .map(
                (worker) =>
                  `<option value="${escapeHtml(worker.id)}" ${
                    worker.id === job.assignedTo ? "selected" : ""
                  }>${escapeHtml(worker.name)}</option>`
              )
              .join("")}
          </select>
          <label class="rate-edit">
            <span>Rate</span>
            <input data-job-rate="${job.id}" aria-label="Hourly rate for ${escapeHtml(job.title)}" value="${escapeHtml(job.payRate)}" inputmode="decimal" />
          </label>
          <button class="mini-button" data-toggle-done="${job.id}" type="button">${
            job.status === "done" ? "Reopen" : "Done"
          }</button>
        </div>
      </div>`;
    })
    .join("");

  const recent = [...state.sessions]
    .sort((a, b) => new Date(b.start) - new Date(a.start))
    .slice(0, 8)
    .map((session) => {
      const job = state.jobs.find((item) => item.id === session.jobId);
      const worker = state.users.find((item) => item.id === session.userId);
      return `<article>
        <div>
          <strong>${escapeHtml(job?.title ?? "Deleted job")}</strong>
          <p>${escapeHtml(worker?.name ?? "Unknown")} - ${dateTime(session.start)} - ${
            session.end ? dateTime(session.end) : "running"
          }</p>
          ${session.note ? `<p class="note">${escapeHtml(session.note)}</p>` : ""}
        </div>
        <div class="session-actions">
          <span>${duration(minutesBetween(session.start, session.end ?? nowIso()))}</span>
          <button class="mini-button danger-mini" data-remove-session="${escapeHtml(session.id)}" type="button">Remove</button>
        </div>
      </article>`;
    })
    .join("");

  panel.innerHTML = `<div class="section-heading"><span aria-hidden="true">Admin</span><h2>Admin</h2></div>
    <div class="section-heading compact"><span aria-hidden="true">Users</span><h2>Users</h2></div>
    <div class="admin-users">${userRows}</div>
    <div class="section-heading compact"><span aria-hidden="true">Jobs</span><h2>Jobs</h2></div>
    <div class="admin-stack">${jobRows}</div>
    <div class="section-heading compact"><span aria-hidden="true">Log</span><h2>Log</h2></div>
    <div class="session-list">${recent}</div>`;
}

document.querySelector("#active-user").addEventListener("change", (event) => {
  setActiveUser(event.target.value);
});

document.querySelector("#user-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = document.querySelector("#new-user-name").value.trim();
  const role = isActiveAdminUnlocked() ? document.querySelector("#new-user-role").value : "worker";
  if (!name) return;

  const newUser = { id: `${role}-${uid()}`, name, role };
  commit((current) => ({
    ...current,
    activeUserId: newUser.id,
    users: [...current.users, newUser],
  }));
  event.target.reset();
});

document.querySelector("#job-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const user = activeUser();
  const title = document.querySelector("#job-title").value.trim();
  if (!title) return;

  const assignedTo = user.role === "worker" ? user.id : document.querySelector("#job-assignee").value;
  const chiefId = document.querySelector("#job-chief").value || admins()[0]?.id || "";
  const newJob = {
    id: uid(),
    title,
    client: document.querySelector("#job-client").value.trim() || "Unassigned",
    description: document.querySelector("#job-description").value.trim(),
    payRate: parsePayRate(document.querySelector("#job-rate").value),
    assignedTo,
    chiefId,
    openedAt: nowIso(),
    initiatedAt: "",
    closedAt: "",
    status: assignedTo ? "assigned" : "open",
    createdAt: nowIso(),
  };

  commitJobCreate(newJob);
  event.target.reset();
});

document.addEventListener("submit", (event) => {
  const manualForm = event.target.closest("[data-manual-time]");
  if (!manualForm) return;

  event.preventDefault();
  const formData = new FormData(manualForm);
  const start = isoFromLocalDateTimeInput(formData.get("start"));
  const end = isoFromLocalDateTimeInput(formData.get("end"));
  const note = String(formData.get("note") ?? "").trim();

  if (!start || !end || new Date(end) <= new Date(start)) {
    showSyncMessage("Past time needs an end time after the start time.");
    return;
  }

  const jobId = manualForm.dataset.manualTime;
  commit((current) => ({
    ...current,
    jobs: current.jobs.map((job) =>
      job.id === jobId ? { ...job, initiatedAt: job.initiatedAt || start } : job
    ),
    sessions: [
      {
        id: uid(),
        jobId,
        userId: activeUser().id,
        start,
        end,
        note: note || "Manual time entry",
      },
      ...current.sessions,
    ],
  }));
  manualForm.reset();
});

document.addEventListener("click", (event) => {
  const clockInJob = event.target.closest("[data-clock-in]");
  const clockOutSession = event.target.closest("[data-clock-out]");
  const claimJob = event.target.closest("[data-claim-job]");
  const toggleDone = event.target.closest("[data-toggle-done]");
  const removeTime = event.target.closest("[data-remove-session]");

  if (clockInJob) {
    const jobId = clockInJob.dataset.clockIn;
    commit((current) => ({
      ...current,
      jobs: current.jobs.map((job) =>
        job.id === jobId
          ? { ...job, assignedTo: job.assignedTo || activeUser().id, initiatedAt: job.initiatedAt || nowIso(), status: "active" }
          : job
      ),
      sessions: [
        {
          id: uid(),
          jobId,
          userId: activeUser().id,
          start: nowIso(),
          end: null,
          note: "",
        },
        ...current.sessions,
      ],
    }));
  }

  if (clockOutSession) {
    const sessionId = clockOutSession.dataset.clockOut;
    const session = state.sessions.find((item) => item.id === sessionId);
    commit((current) => ({
      ...current,
      jobs: current.jobs.map((job) => (session && job.id === session.jobId ? { ...job, status: "assigned" } : job)),
      sessions: current.sessions.map((item) => (item.id === sessionId ? { ...item, end: nowIso() } : item)),
    }));
  }

  if (claimJob) {
    commit((current) => ({
      ...current,
      jobs: current.jobs.map((job) =>
        job.id === claimJob.dataset.claimJob ? { ...job, assignedTo: activeUser().id, status: "assigned" } : job
      ),
    }));
  }

  if (toggleDone) {
    if (!isActiveAdminUnlocked()) {
      showSyncMessage("Admin passcode is required to close jobs.");
      return;
    }

    commit((current) => ({
      ...current,
      jobs: current.jobs.map((job) =>
        job.id === toggleDone.dataset.toggleDone
          ? {
              ...job,
              status: job.status === "done" ? (job.assignedTo ? "assigned" : "open") : "done",
              closedAt: job.status === "done" ? "" : nowIso(),
            }
          : job
      ),
    }));
  }

  if (removeTime) {
    if (!isActiveAdminUnlocked()) {
      showSyncMessage("Admin passcode is required to remove time.");
      return;
    }

    const session = state.sessions.find((item) => item.id === removeTime.dataset.removeSession);
    const worker = session ? userName(session.userId) : "this worker";
    if (!window.confirm(`Remove this time entry for ${worker}?`)) return;
    removeSession(removeTime.dataset.removeSession);
  }
});

document.addEventListener("change", (event) => {
  if (event.target.matches("[data-assign-job]")) {
    if (!isActiveAdminUnlocked()) {
      showSyncMessage("Admin passcode is required to assign jobs.");
      render();
      return;
    }

    commit((current) => ({
      ...current,
      jobs: current.jobs.map((job) =>
        job.id === event.target.dataset.assignJob
          ? {
              ...job,
              assignedTo: event.target.value,
              status: job.status === "done" ? "done" : event.target.value ? "assigned" : "open",
            }
          : job
      ),
    }));
  }

  if (event.target.matches("[data-chief-job]")) {
    if (!isActiveAdminUnlocked()) {
      showSyncMessage("Admin passcode is required to change chiefs.");
      render();
      return;
    }

    commit((current) => ({
      ...current,
      jobs: current.jobs.map((job) =>
        job.id === event.target.dataset.chiefJob ? { ...job, chiefId: event.target.value } : job
      ),
    }));
  }

  if (event.target.matches("[data-user-role]")) {
    if (!isActiveAdminUnlocked()) {
      showSyncMessage("Admin passcode is required to change roles.");
      render();
      return;
    }

    commit((current) => ({
      ...current,
      users: current.users.map((profile) =>
        profile.id === event.target.dataset.userRole ? { ...profile, role: event.target.value } : profile
      ),
    }));
  }
});

document.addEventListener("input", (event) => {
  if (!event.target.matches("[data-note]")) return;
  commit((current) => ({
    ...current,
    sessions: current.sessions.map((session) =>
      session.id === event.target.dataset.note ? { ...session, note: event.target.value } : session
    ),
  }));
});

document.addEventListener("focusout", (event) => {
  if (event.target.matches("[data-user-name]")) {
    if (!isActiveAdminUnlocked()) {
      showSyncMessage("Admin passcode is required to edit profiles.");
      render();
      return;
    }

    const name = event.target.value.trim();
    if (!name) {
      render();
      return;
    }

    commit((current) => ({
      ...current,
      users: current.users.map((profile) =>
        profile.id === event.target.dataset.userName ? { ...profile, name } : profile
      ),
    }));
  }

  if (event.target.matches("[data-job-rate]")) {
    if (!isActiveAdminUnlocked()) {
      showSyncMessage("Admin passcode is required to edit rates.");
      render();
      return;
    }

    commit((current) => ({
      ...current,
      jobs: current.jobs.map((job) =>
        job.id === event.target.dataset.jobRate ? { ...job, payRate: parsePayRate(event.target.value) } : job
      ),
    }));
  }
});

async function disableLocalServiceWorkerCache() {
  if (!("serviceWorker" in navigator)) return;

  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
  } catch (error) {
    console.warn("Could not unregister service workers.", error);
  }

  if (!("caches" in window)) return;

  try {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
  } catch (error) {
    console.warn("Could not clear local caches.", error);
  }
}

disableLocalServiceWorkerCache();

setInterval(() => {
  const isEditing = document.activeElement?.matches("input, textarea, select");
  const hasRunningSession = state.sessions.some((session) => !session.end);
  if (hasRunningSession && !isEditing) render();
}, 1000);
initializeStore();

window.addEventListener("beforeunload", () => {
  if (syncTimer) clearInterval(syncTimer);
});
