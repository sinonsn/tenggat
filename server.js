import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import {
  PROFILES,
  addSubscription,
  appendLog,
  getConfig,
  getLogs,
  getProfileName,
  getProfileSummaries,
  getSubscriptions,
  getTasksStore,
  isValidProfile,
  removeSubscription,
  saveConfig,
  saveTasksStore,
} from "./lib/store.js";
import {
  checkAllProfiles,
  checkAndNotify,
  startScheduler,
  syncAllProfiles,
  syncMoodleTasks,
} from "./lib/scheduler.js";
import { sendEmail, sendWebPush, sendWhatsApp } from "./lib/notifier.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3456;

function getLanAddresses() {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return [];
  }
  try {
    const nets = os.networkInterfaces();
    const ips = [];
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === "IPv4" && !net.internal) {
          ips.push(net.address);
        }
      }
    }
    return ips;
  } catch {
    return [];
  }
}

function getProfileId(req, res) {
  const raw = String(req.query.profile || req.headers["x-profile"] || "abyan")
    .trim()
    .toLowerCase();
  if (!isValidProfile(raw)) {
    res.status(400).json({ error: "Profil tidak ditemukan." });
    return null;
  }
  return raw;
}

const app = express();
app.use(express.json({ limit: "256kb" }));
app.use(express.static(path.join(__dirname, "public")));

async function ensureProfileSynced(profileId) {
  const cfg = getConfig(profileId);
  if (!cfg.icsUrl) return;
  const store = getTasksStore(profileId);
  const intervalMs = Math.max(5, Number(cfg.syncIntervalMinutes) || 15) * 60 * 1000;
  const lastMs = store.lastSyncAt ? new Date(store.lastSyncAt).getTime() : 0;
  if (!lastMs || Date.now() - lastMs >= intervalMs) {
    await syncMoodleTasks(profileId);
  }
}

app.get("/api/profiles", async (_req, res) => {
  await Promise.all(PROFILES.map((p) => ensureProfileSynced(p.id)));
  res.json({ profiles: getProfileSummaries() });
});

app.get("/api/tasks", async (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;
  await ensureProfileSynced(profileId);
  res.json(getTasksStore(profileId));
});

app.post("/api/sync", async (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;
  const store = await syncMoodleTasks(profileId);
  await checkAndNotify(profileId);
  res.json(store);
});

app.post("/api/tasks", (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;

  const { title, course, dueAt, description } = req.body || {};
  if (!title || !String(title).trim()) {
    return res.status(400).json({ error: "Judul tugas wajib diisi." });
  }
  const parsedDue = new Date(dueAt);
  if (!dueAt || Number.isNaN(parsedDue.getTime())) {
    return res.status(400).json({ error: "Tanggal dan jam deadline tidak valid." });
  }

  const store = getTasksStore(profileId);
  const newTask = {
    id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    uid: null,
    source: "manual",
    title: String(title).trim(),
    rawSummary: String(title).trim(),
    course: String(course || "Pribadi").trim() || "Pribadi",
    description: String(description || "").trim(),
    links: [],
    dueAt: parsedDue.toISOString(),
    completed: false,
    notifiedMilestones: [],
    updatedAt: new Date().toISOString(),
  };

  store.items.push(newTask);
  store.items.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  saveTasksStore(profileId, store);

  res.status(201).json(newTask);
});

app.patch("/api/tasks/:id", (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;

  const { id } = req.params;
  const store = getTasksStore(profileId);
  const task = store.items.find((t) => t.id === id);
  if (!task) {
    return res.status(404).json({ error: "Tugas tidak ditemukan." });
  }

  if (typeof req.body?.completed === "boolean") {
    task.completed = req.body.completed;
  }
  task.updatedAt = new Date().toISOString();
  saveTasksStore(profileId, store);
  res.json(task);
});

app.delete("/api/tasks/:id", (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;

  const { id } = req.params;
  const store = getTasksStore(profileId);
  const idx = store.items.findIndex((t) => t.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: "Tugas tidak ditemukan." });
  }
  if (store.items[idx].source !== "manual") {
    return res.status(400).json({
      error: "Tugas dari Moodle disinkronkan otomatis. Tandai selesai saja jika sudah dikumpulkan.",
    });
  }

  store.items.splice(idx, 1);
  saveTasksStore(profileId, store);
  res.json({ deleted: id });
});

function buildSettingsResponse(profileId, config) {
  const subs = getSubscriptions(profileId);
  const lanIps = getLanAddresses();
  return {
    profileId,
    profileName: getProfileName(profileId),
    icsUrl: config.icsUrl,
    syncIntervalMinutes: config.syncIntervalMinutes,
    milestonesHours: config.milestonesHours,
    email: config.email,
    whatsapp: config.whatsapp,
    vapidPublicKey: config.vapid.publicKey,
    pushSubscriptionCount: subs.length,
    lanUrls: lanIps.map((ip) => `http://${ip}:${PORT}/?user=${profileId}`),
  };
}

app.get("/api/settings", (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;
  const config = getConfig(profileId);
  res.json(buildSettingsResponse(profileId, config));
});

app.put("/api/settings", async (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;

  const prev = getConfig(profileId);
  const next = saveConfig(profileId, req.body || {});

  if (next.icsUrl !== prev.icsUrl) {
    await syncMoodleTasks(profileId);
  }

  res.json(buildSettingsResponse(profileId, next));
});

app.post("/api/push/subscribe", (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;

  const sub = req.body;
  if (!sub || !sub.endpoint) {
    return res.status(400).json({ error: "Payload subscription tidak valid." });
  }
  const subs = addSubscription(profileId, sub);
  res.json({ ok: true, count: subs.length });
});

app.post("/api/push/unsubscribe", (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;

  const { endpoint } = req.body || {};
  if (!endpoint) {
    return res.status(400).json({ error: "Endpoint wajib disertakan." });
  }
  const subs = removeSubscription(profileId, endpoint);
  res.json({ ok: true, count: subs.length });
});

app.post("/api/test-notification", async (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;

  const profileName = getProfileName(profileId);
  const { channel } = req.body || {};
  const config = getConfig(profileId);

  if (channel === "email") {
    const payload = {
      subject: `[Tes | ${profileName}] Pengingat Tugas Tenggat`,
      text: `Halo ${profileName}! Koneksi Email Gmail untuk pengingat deadline tugas Learning Anda sudah aktif.`,
      html: `<div style="font-family:system-ui,sans-serif;padding:16px;border:1px solid #D6D3CB;border-top:4px solid #1D4ED8;border-radius:8px;max-width:520px;"><p style="margin:0 0 8px;font-weight:700;color:#1D4ED8;">Tes Pengingat Email (${profileName})</p><p style="margin:0;">Koneksi Gmail SMTP berhasil terhubung. Pengingat H-3, H-1, dan 3 jam sebelum deadline siap dikirim ke kotak masuk Anda.</p></div>`,
    };
    try {
      const result = await sendEmail(config, payload);
      appendLog(profileId, {
        channel: "email",
        milestone: "TES",
        taskTitle: "Tes Koneksi Email",
        status: result.ok ? "sent" : "failed",
        detail: result.detail,
      });
      return res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      return res.status(500).json({ ok: false, detail: err?.message || "Gagal kirim tes email." });
    }
  }

  if (channel === "whatsapp") {
    const msg = `[Tes Pengingat Tenggat | ${profileName}]\nKoneksi WhatsApp berhasil terhubung ke jadwal tugas Learning Anda.`;
    try {
      const result = await sendWhatsApp(config, msg);
      appendLog(profileId, {
        channel: "whatsapp",
        milestone: "TES",
        taskTitle: "Tes Koneksi WhatsApp",
        status: result.ok ? "sent" : "failed",
        detail: result.detail,
      });
      return res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      return res.status(500).json({ ok: false, detail: err?.message || "Gagal kirim tes WA." });
    }
  }

  if (channel === "push") {
    const subs = getSubscriptions(profileId);
    try {
      const result = await sendWebPush(profileId, config, subs, {
        title: `[${profileName}] Tes Notifikasi Tenggat`,
        body: "Notifikasi browser berhasil aktif dan siap mengingatkan deadline tugas Anda.",
        url: `/?user=${profileId}`,
        tag: `test-${profileId}-${Date.now()}`,
      });
      appendLog(profileId, {
        channel: "push",
        milestone: "TES",
        taskTitle: "Tes Notifikasi Browser",
        status: result.ok ? "sent" : "failed",
        detail: result.detail,
      });
      return res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      return res.status(500).json({ ok: false, detail: err?.message || "Gagal kirim Web Push." });
    }
  }

  return res.status(400).json({ error: "Channel tes tidak valid." });
});

app.get("/healthz", (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.all("/api/cron-sync", async (req, res) => {
  const secret = (process.env.CRON_SECRET || "").trim();
  if (secret) {
    const provided = String(req.query.key || req.headers["x-cron-key"] || "").trim();
    if (provided !== secret) {
      return res.status(401).json({ error: "Unauthorized cron key." });
    }
  }

  await syncAllProfiles();
  await checkAllProfiles();
  res.json({
    ok: true,
    syncedAt: new Date().toISOString(),
    profiles: getProfileSummaries(),
  });
});

app.get("/api/logs", (req, res) => {
  const profileId = getProfileId(req, res);
  if (!profileId) return;
  res.json({ items: getLogs(profileId) });
});

// Express JSON error handler for clear diagnostics
app.use((err, _req, res, _next) => {
  console.error("[API ERROR]", err);
  res.status(500).json({ error: err?.message || "Internal Server Error" });
});

if (!process.env.VERCEL) {
  app.listen(PORT, "0.0.0.0", async () => {
    console.log(`Tenggat server berjalan di http://localhost:${PORT}`);
    const lan = getLanAddresses();
    if (lan.length > 0) {
      console.log(`Akses Abyan (Wi-Fi): http://${lan[0]}:${PORT}/?user=abyan`);
      console.log(`Akses Naira (Wi-Fi): http://${lan[0]}:${PORT}/?user=naira`);
    }
    await syncAllProfiles();
    await checkAllProfiles();
    startScheduler();
  });
}

export default app;
