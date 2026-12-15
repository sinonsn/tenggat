const PROFILES = {
  abyan: "Abyan",
  naira: "Naira",
};

const state = {
  profile: "abyan",
  tasks: [],
  lastSyncAt: null,
  lastSyncError: null,
  statusFilter: "upcoming",
  courseFilter: "all",
  settings: null,
  activeView: "tasks",
};

const els = {
  themeToggle: document.getElementById("theme-toggle"),
  profileBtns: document.querySelectorAll(".profile-btn"),
  countAbyan: document.getElementById("count-abyan"),
  countNaira: document.getElementById("count-naira"),
  focalOwnerLabel: document.getElementById("focal-owner-label"),
  headingSettings: document.getElementById("heading-settings"),
  headingLogs: document.getElementById("heading-logs"),
  btnEmptySetup: document.getElementById("btn-empty-setup"),
  navTabs: document.querySelectorAll(".nav-tab"),
  views: {
    tasks: document.getElementById("view-tasks"),
    settings: document.getElementById("view-settings"),
    logs: document.getElementById("view-logs"),
  },
  liveBanner: document.getElementById("live-banner"),
  syncStatusText: document.getElementById("sync-status-text"),
  focalContent: document.getElementById("focal-content"),
  filterChips: document.querySelectorAll(".filter-chip"),
  courseFilter: document.getElementById("course-filter"),
  btnSync: document.getElementById("btn-sync"),
  btnOpenAdd: document.getElementById("btn-open-add"),
  tasksLoading: document.getElementById("tasks-loading"),
  tasksError: document.getElementById("tasks-error"),
  tasksErrorMsg: document.getElementById("tasks-error-msg"),
  btnRetryLoad: document.getElementById("btn-retry-load"),
  tasksEmpty: document.getElementById("tasks-empty"),
  tasksEmptyMsg: document.getElementById("tasks-empty-msg"),
  taskList: document.getElementById("task-list"),

  settingsForm: document.getElementById("settings-form"),
  inputIcsUrl: document.getElementById("input-ics-url"),
  inputSyncInterval: document.getElementById("input-sync-interval"),
  inputEmailEnabled: document.getElementById("input-email-enabled"),
  emailFields: document.getElementById("email-fields"),
  inputEmailUser: document.getElementById("input-email-user"),
  inputEmailPass: document.getElementById("input-email-pass"),
  inputEmailTo: document.getElementById("input-email-to"),
  btnTestEmail: document.getElementById("btn-test-email"),
  inputWaProvider: document.getElementById("input-wa-provider"),
  waFields: document.getElementById("wa-fields"),
  inputWaPhone: document.getElementById("input-wa-phone"),
  inputWaApiKey: document.getElementById("input-wa-apikey"),
  btnTestWa: document.getElementById("btn-test-wa"),
  pushStatusBadge: document.getElementById("push-status-badge"),
  btnEnablePush: document.getElementById("btn-enable-push"),
  btnTestPush: document.getElementById("btn-test-push"),
  lanAccessBox: document.getElementById("lan-access-box"),
  lanUrlText: document.getElementById("lan-url-text"),

  btnRefreshLogs: document.getElementById("btn-refresh-logs"),
  logsEmpty: document.getElementById("logs-empty"),
  logsList: document.getElementById("logs-list"),

  addDialog: document.getElementById("add-task-dialog"),
  addForm: document.getElementById("add-task-form"),
  manualTitle: document.getElementById("manual-title"),
  manualCourse: document.getElementById("manual-course"),
  manualDue: document.getElementById("manual-due"),
  manualDesc: document.getElementById("manual-desc"),
  addFormError: document.getElementById("add-form-error"),
  btnCloseDialog: document.getElementById("btn-close-dialog"),
  btnCancelDialog: document.getElementById("btn-cancel-dialog"),
};

let bannerTimer = null;

function apiUrl(endpoint) {
  const sep = endpoint.includes("?") ? "&" : "?";
  return `${endpoint}${sep}profile=${encodeURIComponent(state.profile)}`;
}

function getProfileName(id = state.profile) {
  return PROFILES[id] || "Abyan";
}

function detectInitialProfile() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = (params.get("user") || params.get("profile") || "").toLowerCase();
  if (PROFILES[fromUrl]) return fromUrl;
  const fromStorage = (localStorage.getItem("tenggat-profile") || "").toLowerCase();
  if (PROFILES[fromStorage]) return fromStorage;
  return "abyan";
}

async function loadProfileCounts() {
  try {
    const res = await fetch("/api/profiles");
    if (!res.ok) return;
    const data = await res.json();
    const list = data.profiles || [];
    const abyan = list.find((p) => p.id === "abyan");
    const naira = list.find((p) => p.id === "naira");
    if (abyan && els.countAbyan) els.countAbyan.textContent = String(abyan.upcomingCount);
    if (naira && els.countNaira) els.countNaira.textContent = String(naira.upcomingCount);
  } catch {
    // Non-blocking badge refresh
  }
}

async function applyProfile(profileId, { reload = true } = {}) {
  const valid = PROFILES[profileId] ? profileId : "abyan";
  state.profile = valid;
  state.courseFilter = "all";
  document.documentElement.setAttribute("data-profile", valid);
  localStorage.setItem("tenggat-profile", valid);

  const url = new URL(window.location.href);
  url.searchParams.set("user", valid);
  window.history.replaceState({}, "", url.toString());

  els.profileBtns.forEach((btn) => {
    const active = btn.dataset.profile === valid;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  const name = getProfileName(valid);
  if (els.focalOwnerLabel) els.focalOwnerLabel.textContent = `Tugas Terdekat (${name})`;
  if (els.headingSettings) els.headingSettings.textContent = `Pengaturan Sinkronisasi & Notifikasi: ${name}`;
  if (els.headingLogs) els.headingLogs.textContent = `Riwayat Notifikasi: ${name}`;

  if (reload) {
    await Promise.all([loadSettings(), loadTasks(), loadProfileCounts()]);
    if (state.activeView === "logs") {
      await loadLogs();
    } else if (state.activeView === "settings") {
      updatePushStatusUI();
    }
  }
}

els.profileBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.profile;
    if (target && target !== state.profile) {
      applyProfile(target, { reload: true });
    }
  });
});

if (els.btnEmptySetup) {
  els.btnEmptySetup.addEventListener("click", () => {
    switchView("settings");
    els.inputIcsUrl.focus();
  });
}

function showBanner(message, type = "ok") {
  els.liveBanner.textContent = message;
  els.liveBanner.className = `toast ${type === "error" ? "is-error" : "is-ok"}`;
  els.liveBanner.hidden = false;
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    els.liveBanner.hidden = true;
  }, 5000);
}

function formatWibDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return (
    new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      weekday: "short",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d) + " WIB"
  );
}

function formatCountdown(iso) {
  const diff = new Date(iso).getTime() - Date.now();
  if (Number.isNaN(diff)) return { text: "-", level: "normal", overdue: false };

  if (diff <= 0) {
    const agoHrs = Math.floor(Math.abs(diff) / 3600000);
    if (agoHrs < 24) {
      return { text: `Terlewat ${Math.max(1, agoHrs)} jam`, level: "urgent", overdue: true };
    }
    const agoDays = Math.floor(agoHrs / 24);
    return { text: `Terlewat ${agoDays} hari`, level: "urgent", overdue: true };
  }

  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  let text = "";
  if (days > 0) {
    text = `${days} hari ${hrs} jam lagi`;
  } else if (hrs > 0) {
    text = `${hrs} jam ${mins} menit lagi`;
  } else {
    text = `${mins} menit ${secs} detik lagi`;
  }

  const hoursLeft = diff / 3600000;
  let level = "normal";
  if (hoursLeft <= 3) level = "urgent";
  else if (hoursLeft <= 24) level = "soon";

  return { text, level, overdue: false };
}

/* Theme Handling (R-34) */
function initTheme() {
  const saved = localStorage.getItem("tenggat-theme");
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const initial = saved || (prefersDark ? "dark" : "light");
  applyTheme(initial);
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("tenggat-theme", theme);
  const isDark = theme === "dark";
  els.themeToggle.textContent = isDark ? "Mode Terang" : "Mode Gelap";
  els.themeToggle.setAttribute("aria-pressed", String(isDark));
}

els.themeToggle.addEventListener("click", () => {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(current === "dark" ? "light" : "dark");
});

/* Navigation */
function switchView(viewName) {
  state.activeView = viewName;
  els.navTabs.forEach((tab) => {
    const active = tab.dataset.view === viewName;
    tab.classList.toggle("is-active", active);
    if (active) {
      tab.setAttribute("aria-current", "page");
    } else {
      tab.removeAttribute("aria-current");
    }
  });

  Object.entries(els.views).forEach(([key, section]) => {
    section.hidden = key !== viewName;
  });

  if (viewName === "logs") {
    loadLogs();
  } else if (viewName === "settings") {
    updatePushStatusUI();
  }
}

els.navTabs.forEach((tab) => {
  tab.addEventListener("click", () => switchView(tab.dataset.view));
});

/* Load & Render Tasks */
async function loadTasks() {
  els.tasksLoading.hidden = false;
  els.tasksError.hidden = true;
  els.tasksEmpty.hidden = true;
  els.taskList.innerHTML = "";

  try {
    const res = await fetch(apiUrl("/api/tasks"));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.tasks = Array.isArray(data.items) ? data.items : [];
    state.lastSyncAt = data.lastSyncAt;
    state.lastSyncError = data.lastSyncError;

    els.tasksLoading.hidden = true;
    populateCourseOptions();
    renderTasksView();
  } catch (err) {
    els.tasksLoading.hidden = true;
    els.tasksError.hidden = false;
    els.tasksErrorMsg.textContent = `Gagal memuat tugas: ${err.message}`;
  }
}

function populateCourseOptions() {
  const prev = state.courseFilter;
  const courses = [...new Set(state.tasks.map((t) => t.course || "Umum"))].sort();
  els.courseFilter.innerHTML = '<option value="all">Semua Mata Kuliah</option>';
  for (const c of courses) {
    const opt = document.createElement("option");
    opt.value = c;
    opt.textContent = c;
    els.courseFilter.appendChild(opt);
  }
  els.courseFilter.value = courses.includes(prev) ? prev : "all";
  state.courseFilter = els.courseFilter.value;
}

function renderFocalCard() {
  if (state.lastSyncAt) {
    const syncTime = formatWibDate(state.lastSyncAt);
    els.syncStatusText.textContent = state.lastSyncError
      ? `Sinkronisasi gagal (${syncTime})`
      : `Sinkron terakhir: ${syncTime}`;
  } else if (state.settings && !state.settings.icsUrl) {
    els.syncStatusText.textContent = `Kalender ${getProfileName()} belum diatur`;
  } else {
    els.syncStatusText.textContent = "Belum disinkronkan";
  }

  const now = Date.now();
  const nextTask = state.tasks
    .filter((t) => !t.completed && new Date(t.dueAt).getTime() > now)
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())[0];

  els.focalContent.innerHTML = "";
  if (!nextTask) {
    const p = document.createElement("p");
    p.className = "muted-text";
    p.textContent =
      "Tidak ada tugas mendatang yang belum selesai. Gunakan tombol Sinkronkan Sekarang untuk cek pembaruan dari e-learning.";
    els.focalContent.appendChild(p);
    return;
  }

  const left = document.createElement("div");
  const tag = document.createElement("span");
  tag.className = "course-tag";
  tag.textContent = nextTask.course || "Umum";

  const title = document.createElement("p");
  title.className = "focal-title";
  title.textContent = nextTask.title;

  const due = document.createElement("p");
  due.className = "muted-text";
  due.textContent = `Batas waktu: ${formatWibDate(nextTask.dueAt)}`;

  left.append(tag, title, due);

  const right = document.createElement("div");
  right.className = "focal-countdown";
  right.dataset.dueAt = nextTask.dueAt;
  right.textContent = formatCountdown(nextTask.dueAt).text;

  els.focalContent.append(left, right);
}

function getFilteredTasks() {
  const now = Date.now();
  return state.tasks.filter((t) => {
    if (state.courseFilter !== "all" && (t.course || "Umum") !== state.courseFilter) {
      return false;
    }
    const dueMs = new Date(t.dueAt).getTime();
    if (state.statusFilter === "upcoming") {
      return !t.completed && dueMs > now;
    }
    if (state.statusFilter === "overdue") {
      return !t.completed && dueMs <= now;
    }
    if (state.statusFilter === "completed") {
      return t.completed;
    }
    return true;
  });
}

function renderTasksView() {
  renderFocalCard();
  const filtered = getFilteredTasks();
  els.taskList.innerHTML = "";

  if (filtered.length === 0) {
    els.tasksEmpty.hidden = false;
    const needsIcs = state.tasks.length === 0 && state.settings && !state.settings.icsUrl;
    if (needsIcs && state.statusFilter === "upcoming") {
      els.tasksEmptyMsg.textContent = `Kalender e-learning ${getProfileName()} belum dihubungkan. Tempel link .ics Moodle ${getProfileName()} di Pengaturan & Notif.`;
      if (els.btnEmptySetup) els.btnEmptySetup.hidden = false;
    } else {
      const labels = {
        upcoming: "Tidak ada tugas mendatang saat ini.",
        overdue: "Tidak ada tugas yang terlewat.",
        completed: "Belum ada tugas yang ditandai selesai.",
        all: "Daftar tugas masih kosong.",
      };
      els.tasksEmptyMsg.textContent = labels[state.statusFilter] || "Tidak ada tugas.";
      if (els.btnEmptySetup) els.btnEmptySetup.hidden = true;
    }
    return;
  }

  els.tasksEmpty.hidden = true;
  if (els.btnEmptySetup) els.btnEmptySetup.hidden = true;

  for (const task of filtered) {
    const li = document.createElement("li");
    li.className = `task-card${task.completed ? " is-completed" : ""}`;

    const top = document.createElement("div");
    top.className = "task-top";

    const checkWrap = document.createElement("div");
    checkWrap.className = "task-check-wrap";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "task-checkbox";
    checkbox.checked = Boolean(task.completed);
    checkbox.id = `check-${task.id}`;
    checkbox.setAttribute("aria-label", `Tandai selesai: ${task.title}`);
    checkbox.addEventListener("change", () => toggleTaskCompleted(task.id, checkbox.checked));

    const info = document.createElement("div");
    info.className = "task-main-info";

    const badges = document.createElement("div");
    badges.className = "task-badges";

    const courseTag = document.createElement("span");
    courseTag.className = "course-tag";
    courseTag.textContent = task.course || "Umum";
    badges.appendChild(courseTag);

    const cd = formatCountdown(task.dueAt);
    const urgTag = document.createElement("span");
    if (task.completed) {
      urgTag.className = "urgency-tag is-done";
      urgTag.textContent = "Selesai";
    } else {
      urgTag.className = `urgency-tag is-${cd.level}`;
      urgTag.dataset.countdownId = task.id;
      urgTag.dataset.dueAt = task.dueAt;
      urgTag.textContent = cd.text;
    }
    badges.appendChild(urgTag);

    if (task.source === "manual") {
      const manualTag = document.createElement("span");
      manualTag.className = "urgency-tag is-normal";
      manualTag.textContent = "Manual";
      badges.appendChild(manualTag);
    }

    const titleEl = document.createElement("h3");
    titleEl.className = "task-title";
    titleEl.textContent = task.title;

    const dueEl = document.createElement("p");
    dueEl.className = "task-due";
    dueEl.textContent = `Deadline: ${formatWibDate(task.dueAt)}`;

    info.append(badges, titleEl, dueEl);
    checkWrap.append(checkbox, info);
    top.appendChild(checkWrap);

    if (task.source === "manual") {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger-text";
      delBtn.textContent = "Hapus";
      delBtn.setAttribute("aria-label", `Hapus tugas manual ${task.title}`);
      delBtn.addEventListener("click", () => deleteManualTask(task.id));
      top.appendChild(delBtn);
    }

    li.appendChild(top);

    if (task.description || (task.links && task.links.length > 0)) {
      const details = document.createElement("details");
      details.className = "task-details";

      const summary = document.createElement("summary");
      summary.textContent = "Lihat rincian & tautan tugas";
      details.appendChild(summary);

      if (task.description) {
        const desc = document.createElement("p");
        desc.className = "task-desc";
        desc.textContent = task.description;
        details.appendChild(desc);
      }

      if (task.links && task.links.length > 0) {
        const linksWrap = document.createElement("div");
        linksWrap.className = "task-links";
        task.links.forEach((href, idx) => {
          const a = document.createElement("a");
          a.href = href;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = `Buka tautan e-learning (${idx + 1})`;
          linksWrap.appendChild(a);
        });
        details.appendChild(linksWrap);
      }

      li.appendChild(details);
    }

    els.taskList.appendChild(li);
  }
}

/* Live countdown updater every 1 second */
setInterval(() => {
  if (state.activeView !== "tasks") return;
  document.querySelectorAll("[data-due-at]").forEach((el) => {
    const dueAt = el.dataset.dueAt;
    if (!dueAt) return;
    el.textContent = formatCountdown(dueAt).text;
  });
}, 1000);

/* Task Actions */
async function toggleTaskCompleted(id, completed) {
  try {
    const res = await fetch(apiUrl(`/api/tasks/${encodeURIComponent(id)}`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ completed }),
    });
    if (!res.ok) throw new Error("Gagal mengubah status tugas.");
    const updated = await res.json();
    const idx = state.tasks.findIndex((t) => t.id === id);
    if (idx >= 0) state.tasks[idx] = updated;
    renderTasksView();
    loadProfileCounts();
    showBanner(completed ? "Tugas ditandai selesai." : "Tugas dikembalikan ke daftar aktif.");
  } catch (err) {
    showBanner(err.message, "error");
    loadTasks();
  }
}

async function deleteManualTask(id) {
  try {
    const res = await fetch(apiUrl(`/api/tasks/${encodeURIComponent(id)}`), { method: "DELETE" });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || "Gagal menghapus tugas.");
    }
    state.tasks = state.tasks.filter((t) => t.id !== id);
    populateCourseOptions();
    renderTasksView();
    loadProfileCounts();
    showBanner("Tugas manual dihapus.");
  } catch (err) {
    showBanner(err.message, "error");
  }
}

els.btnSync.addEventListener("click", async () => {
  const orig = els.btnSync.textContent;
  els.btnSync.disabled = true;
  els.btnSync.textContent = "Menyinkronkan...";
  try {
    const res = await fetch(apiUrl("/api/sync"), { method: "POST" });
    const data = await res.json();
    state.tasks = Array.isArray(data.items) ? data.items : [];
    state.lastSyncAt = data.lastSyncAt;
    state.lastSyncError = data.lastSyncError;
    populateCourseOptions();
    renderTasksView();
    loadProfileCounts();
    if (data.lastSyncError) {
      showBanner(`Sinkronisasi bermasalah: ${data.lastSyncError}`, "error");
    } else if (!state.settings?.icsUrl) {
      showBanner(`Link .ics ${getProfileName()} belum diisi di Pengaturan & Notif.`, "error");
    } else {
      showBanner(`Berhasil sinkron (${state.tasks.length} tugas ${getProfileName()}).`);
    }
  } catch (err) {
    showBanner(`Gagal menyinkronkan: ${err.message}`, "error");
  } finally {
    els.btnSync.disabled = false;
    els.btnSync.textContent = orig;
  }
});

els.btnRetryLoad.addEventListener("click", loadTasks);

els.filterChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    state.statusFilter = chip.dataset.status;
    els.filterChips.forEach((c) => c.classList.toggle("is-active", c === chip));
    renderTasksView();
  });
});

els.courseFilter.addEventListener("change", () => {
  state.courseFilter = els.courseFilter.value;
  renderTasksView();
});

/* Add Manual Task Dialog */
function openAddDialog() {
  els.addForm.reset();
  els.addFormError.hidden = true;
  if (typeof els.addDialog.showModal === "function") {
    els.addDialog.showModal();
  } else {
    els.addDialog.setAttribute("open", "");
  }
  els.manualTitle.focus();
}

function closeAddDialog() {
  if (typeof els.addDialog.close === "function") {
    els.addDialog.close();
  } else {
    els.addDialog.removeAttribute("open");
  }
}

els.btnOpenAdd.addEventListener("click", openAddDialog);
els.btnCloseDialog.addEventListener("click", closeAddDialog);
els.btnCancelDialog.addEventListener("click", closeAddDialog);

els.addForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.addFormError.hidden = true;

  const title = els.manualTitle.value.trim();
  const course = els.manualCourse.value.trim() || "Pribadi";
  const dueLocal = els.manualDue.value;
  const description = els.manualDesc.value.trim();

  if (!title) {
    els.addFormError.textContent = "Judul tugas wajib diisi.";
    els.addFormError.hidden = false;
    els.manualTitle.focus();
    return;
  }
  if (!dueLocal) {
    els.addFormError.textContent = "Tanggal dan jam deadline wajib diisi.";
    els.addFormError.hidden = false;
    els.manualDue.focus();
    return;
  }

  try {
    const dueIso = new Date(dueLocal).toISOString();
    const res = await fetch(apiUrl("/api/tasks"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, course, dueAt: dueIso, description }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Gagal menyimpan tugas.");

    state.tasks.push(data);
    state.tasks.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
    populateCourseOptions();
    renderTasksView();
    loadProfileCounts();
    closeAddDialog();
    showBanner(`Tugas baru ditambahkan ke profil ${getProfileName()}.`);
  } catch (err) {
    els.addFormError.textContent = err.message;
    els.addFormError.hidden = false;
  }
});

/* Settings & Notifications */
async function loadSettings() {
  try {
    const res = await fetch(apiUrl("/api/settings"));
    if (!res.ok) return;
    const data = await res.json();
    state.settings = data;

    els.inputIcsUrl.value = data.icsUrl || "";
    els.inputSyncInterval.value = String(data.syncIntervalMinutes || 15);
    els.inputEmailEnabled.value = data.email?.enabled ? "true" : "false";
    els.inputEmailUser.value = data.email?.user || "";
    els.inputEmailPass.value = data.email?.pass || "";
    els.inputEmailTo.value = data.email?.to || "";
    toggleEmailFieldsVisibility();
    els.inputWaProvider.value = data.whatsapp?.provider || "none";
    els.inputWaPhone.value = data.whatsapp?.phone || "";
    els.inputWaApiKey.value = data.whatsapp?.apiKey || "";
    toggleWaFieldsVisibility();

    if (Array.isArray(data.lanUrls) && data.lanUrls.length > 0) {
      els.lanUrlText.textContent = data.lanUrls[0];
      els.lanAccessBox.hidden = false;
    } else {
      els.lanAccessBox.hidden = true;
    }
  } catch {
    // Silent fallback; user can retry in Settings
  }
}

function toggleEmailFieldsVisibility() {
  const active = els.inputEmailEnabled.value === "true";
  els.emailFields.hidden = !active;
}

els.inputEmailEnabled.addEventListener("change", toggleEmailFieldsVisibility);

function toggleWaFieldsVisibility() {
  const active = els.inputWaProvider.value !== "none";
  els.waFields.hidden = !active;
}

els.inputWaProvider.addEventListener("change", toggleWaFieldsVisibility);

els.settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    icsUrl: els.inputIcsUrl.value.trim(),
    syncIntervalMinutes: Number(els.inputSyncInterval.value) || 15,
    email: {
      enabled: els.inputEmailEnabled.value === "true",
      user: els.inputEmailUser.value.trim(),
      pass: els.inputEmailPass.value.trim(),
      to: els.inputEmailTo.value.trim(),
    },
    whatsapp: {
      provider: els.inputWaProvider.value,
      phone: els.inputWaPhone.value.trim(),
      apiKey: els.inputWaApiKey.value.trim(),
    },
  };

  try {
    const res = await fetch(apiUrl("/api/settings"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Gagal menyimpan pengaturan.");
    state.settings = await res.json();
    showBanner(`Pengaturan ${getProfileName()} disimpan.`);
    await Promise.all([loadTasks(), loadProfileCounts()]);
  } catch (err) {
    showBanner(err.message, "error");
  }
});

els.btnTestEmail.addEventListener("click", async () => {
  await fetch(apiUrl("/api/settings"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: {
        enabled: els.inputEmailEnabled.value === "true",
        user: els.inputEmailUser.value.trim(),
        pass: els.inputEmailPass.value.trim(),
        to: els.inputEmailTo.value.trim(),
      },
    }),
  }).catch(() => {});

  els.btnTestEmail.disabled = true;
  try {
    const res = await fetch(apiUrl("/api/test-notification"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "email" }),
    });
    const data = await res.json();
    showBanner(data.detail || (data.ok ? "Tes Email terkirim." : "Tes Email gagal."), data.ok ? "ok" : "error");
  } catch (err) {
    showBanner(err.message, "error");
  } finally {
    els.btnTestEmail.disabled = false;
  }
});

els.btnTestWa.addEventListener("click", async () => {
  // Save current WA fields first so user doesn't have to click save twice
  await fetch(apiUrl("/api/settings"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      whatsapp: {
        provider: els.inputWaProvider.value,
        phone: els.inputWaPhone.value.trim(),
        apiKey: els.inputWaApiKey.value.trim(),
      },
    }),
  }).catch(() => {});

  els.btnTestWa.disabled = true;
  try {
    const res = await fetch(apiUrl("/api/test-notification"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "whatsapp" }),
    });
    const data = await res.json();
    showBanner(data.detail || (data.ok ? "Tes WhatsApp terkirim." : "Tes WhatsApp gagal."), data.ok ? "ok" : "error");
  } catch (err) {
    showBanner(err.message, "error");
  } finally {
    els.btnTestWa.disabled = false;
  }
});

/* Web Push PWA */
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function updatePushStatusUI() {
  if (!("Notification" in window)) {
    els.pushStatusBadge.textContent = "Browser tidak mendukung Notification API";
    return;
  }
  const perm = Notification.permission;
  const subCount = state.settings?.pushSubscriptionCount || 0;
  if (perm === "granted") {
    els.pushStatusBadge.textContent = `Diizinkan (${subCount} perangkat Push terdaftar)`;
  } else if (perm === "denied") {
    els.pushStatusBadge.textContent = "Diblokir di pengaturan browser";
  } else {
    els.pushStatusBadge.textContent = "Belum diaktifkan";
  }
}

async function registerPushSubscription() {
  if (!("Notification" in window)) {
    showBanner("Browser ini tidak mendukung notifikasi.", "error");
    return;
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    updatePushStatusUI();
    showBanner("Izin notifikasi ditolak browser.", "error");
    return;
  }

  if ("serviceWorker" in navigator && "PushManager" in window && state.settings?.vapidPublicKey) {
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(state.settings.vapidPublicKey),
        });
      }
      const res = await fetch(apiUrl("/api/push/subscribe"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub),
      });
      const data = await res.json();
      if (state.settings) state.settings.pushSubscriptionCount = data.count;
      updatePushStatusUI();
      showBanner("Notifikasi Browser Push berhasil diaktifkan.");
      return;
    } catch (err) {
      updatePushStatusUI();
      showBanner(
        `Izin notifikasi aktif, tetapi Push latar belakang butuh HTTPS atau localhost (${err.message}).`,
        "error"
      );
      return;
    }
  }

  updatePushStatusUI();
  showBanner("Izin notifikasi browser aktif.");
}

els.btnEnablePush.addEventListener("click", registerPushSubscription);

els.btnTestPush.addEventListener("click", async () => {
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      const res = await fetch(apiUrl("/api/test-notification"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "push" }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        showBanner(data.detail);
        return;
      }
    } catch {
      // Fallback to direct Notification API when tab is open
    }
    new Notification("Tes Notifikasi Tenggat", {
      body: "Notifikasi browser aktif dan siap mengingatkan deadline tugas Anda.",
      icon: "/icon.svg",
    });
    showBanner("Notifikasi tes ditampilkan di browser.");
  } else {
    showBanner("Klik Aktifkan Notifikasi Browser terlebih dahulu.", "error");
  }
});

/* Logs View */
async function loadLogs() {
  try {
    const res = await fetch(apiUrl("/api/logs"));
    if (!res.ok) throw new Error("Gagal mengambil riwayat.");
    const data = await res.json();
    const items = Array.isArray(data.items) ? data.items : [];

    els.logsList.innerHTML = "";
    if (items.length === 0) {
      els.logsEmpty.hidden = false;
      return;
    }
    els.logsEmpty.hidden = true;

    for (const log of items) {
      const li = document.createElement("li");
      li.className = "log-item";

      const left = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = `[${log.channel.toUpperCase()} | ${log.milestone}] ${log.taskTitle}`;
      const detail = document.createElement("p");
      detail.className = "muted-text";
      detail.textContent = log.detail || "";
      left.append(title, detail);

      const right = document.createElement("div");
      const badge = document.createElement("span");
      badge.className = `urgency-tag ${log.status === "sent" ? "is-done" : "is-urgent"}`;
      badge.textContent = log.status === "sent" ? "Terkirim" : "Gagal";
      const time = document.createElement("p");
      time.className = "muted-text";
      time.textContent = formatWibDate(log.timestamp);
      right.append(badge, time);

      li.append(left, right);
      els.logsList.appendChild(li);
    }
  } catch (err) {
    showBanner(err.message, "error");
  }
}

els.btnRefreshLogs.addEventListener("click", loadLogs);

/* Boot */
initTheme();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
applyProfile(detectInitialProfile(), { reload: true });
