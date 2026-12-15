import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import webpush from "web-push";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const memoryCache = new Map();

function resolveDataDir() {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.join(os.tmpdir(), "tenggat-data");
  }
  const localDir = path.join(__dirname, "..", "data");
  try {
    fs.mkdirSync(localDir, { recursive: true });
    fs.accessSync(localDir, fs.constants.W_OK);
    return localDir;
  } catch {
    return path.join(os.tmpdir(), "tenggat-data");
  }
}

const DATA_DIR = resolveDataDir();
const PROFILES_DIR = path.join(DATA_DIR, "profiles");
const VAPID_PATH = path.join(DATA_DIR, "vapid.json");

export const PROFILES = [
  { id: "abyan", name: "Abyan" },
  { id: "naira", name: "Naira" },
];

export function isValidProfile(id) {
  return PROFILES.some((p) => p.id === id);
}

export function getProfileName(id) {
  return PROFILES.find((p) => p.id === id)?.name || "Abyan";
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function readJson(filePath, fallback) {
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      memoryCache.set(filePath, parsed);
      return parsed;
    } catch {
      // Fall through to memory cache / fallback
    }
  }
  if (memoryCache.has(filePath)) {
    return structuredClone(memoryCache.get(filePath));
  }
  return fallback;
}

function writeJson(filePath, data) {
  memoryCache.set(filePath, structuredClone(data));
  try {
    ensureDir(path.dirname(filePath));
    const unique = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const tmpPath = `${filePath}.${unique}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.error(`[store] writeJson fallback to memory for ${filePath}:`, err?.message);
  }
}

let migrated = false;
function ensureMigrated() {
  if (migrated) return;
  migrated = true;

  ensureDir(DATA_DIR);
  ensureDir(PROFILES_DIR);

  const abyanDir = path.join(PROFILES_DIR, "abyan");
  const legacyConfigPath = path.join(DATA_DIR, "config.json");
  const abyanConfigPath = path.join(abyanDir, "config.json");

  // Migrate legacy single-user files into profiles/abyan on first boot
  if (!fs.existsSync(abyanConfigPath) && fs.existsSync(legacyConfigPath)) {
    ensureDir(abyanDir);
    const legacyConfig = readJson(legacyConfigPath, null);
    if (legacyConfig?.vapid?.publicKey && legacyConfig?.vapid?.privateKey && !fs.existsSync(VAPID_PATH)) {
      writeJson(VAPID_PATH, legacyConfig.vapid);
    }

    for (const fileName of ["config.json", "tasks.json", "subscriptions.json", "logs.json"]) {
      const src = path.join(DATA_DIR, fileName);
      const dst = path.join(abyanDir, fileName);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.copyFileSync(src, dst);
      }
    }
  }
}

export function getSharedVapid() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY.trim(),
      privateKey: process.env.VAPID_PRIVATE_KEY.trim(),
    };
  }
  ensureMigrated();
  const existing = readJson(VAPID_PATH, null);
  if (existing?.publicKey && existing?.privateKey) {
    return existing;
  }
  const generated = webpush.generateVAPIDKeys();
  writeJson(VAPID_PATH, generated);
  return generated;
}

function profileFile(profileId, fileName) {
  ensureMigrated();
  const safeId = isValidProfile(profileId) ? profileId : "abyan";
  return path.join(PROFILES_DIR, safeId, fileName);
}

export function getConfig(profileId = "abyan") {
  const safeId = isValidProfile(profileId) ? profileId : "abyan";
  const cfgPath = profileFile(safeId, "config.json");
  const existing = readJson(cfgPath, null);
  const vapid = getSharedVapid();
  const envPrefix = safeId.toUpperCase();

  const envIcs = process.env[`${envPrefix}_ICS_URL`] || "";
  const envEmailUser = process.env[`${envPrefix}_EMAIL_USER`] || "";
  const envEmailPass = process.env[`${envPrefix}_EMAIL_PASS`] || "";
  const envEmailTo = process.env[`${envPrefix}_EMAIL_TO`] || "";
  const envWaProvider = process.env[`${envPrefix}_WA_PROVIDER`] || "none";
  const envWaPhone = process.env[`${envPrefix}_WA_PHONE`] || "";
  const envWaKey = process.env[`${envPrefix}_WA_APIKEY`] || "";

  const defaultEmailEnabled = Boolean(envEmailUser && envEmailPass);

  const config = {
    icsUrl: existing?.icsUrl ?? envIcs,
    syncIntervalMinutes: Number(existing?.syncIntervalMinutes) || 15,
    milestonesHours: Array.isArray(existing?.milestonesHours)
      ? existing.milestonesHours
      : [72, 24, 3],
    email: {
      enabled:
        existing?.email?.enabled !== undefined
          ? Boolean(existing.email.enabled)
          : defaultEmailEnabled,
      smtpHost: existing?.email?.smtpHost || "smtp.gmail.com",
      smtpPort: Number(existing?.email?.smtpPort) || 465,
      user: existing?.email?.user ?? envEmailUser,
      pass: existing?.email?.pass ?? envEmailPass,
      to: existing?.email?.to ?? envEmailTo,
    },
    whatsapp: {
      provider: existing?.whatsapp?.provider ?? envWaProvider,
      phone: existing?.whatsapp?.phone ?? envWaPhone,
      apiKey: existing?.whatsapp?.apiKey ?? envWaKey,
    },
    vapid,
  };

  if (!existing || !existing.email) {
    writeJson(cfgPath, config);
  }
  return config;
}

export function saveConfig(profileId = "abyan", partial = {}) {
  const safeId = isValidProfile(profileId) ? profileId : "abyan";
  const current = getConfig(safeId);
  const next = {
    ...current,
    icsUrl: typeof partial.icsUrl === "string" ? partial.icsUrl.trim() : current.icsUrl,
    syncIntervalMinutes:
      partial.syncIntervalMinutes !== undefined
        ? Math.max(5, Number(partial.syncIntervalMinutes) || 15)
        : current.syncIntervalMinutes,
    milestonesHours: Array.isArray(partial.milestonesHours)
      ? partial.milestonesHours
      : current.milestonesHours,
    email: {
      enabled:
        partial.email?.enabled !== undefined
          ? Boolean(partial.email.enabled)
          : current.email.enabled,
      smtpHost:
        partial.email?.smtpHost !== undefined
          ? String(partial.email.smtpHost).trim() || "smtp.gmail.com"
          : current.email.smtpHost,
      smtpPort:
        partial.email?.smtpPort !== undefined
          ? Number(partial.email.smtpPort) || 465
          : current.email.smtpPort,
      user:
        partial.email?.user !== undefined
          ? String(partial.email.user).trim()
          : current.email.user,
      pass:
        partial.email?.pass !== undefined
          ? String(partial.email.pass).trim()
          : current.email.pass,
      to:
        partial.email?.to !== undefined
          ? String(partial.email.to).trim()
          : current.email.to,
    },
    whatsapp: {
      provider: partial.whatsapp?.provider ?? current.whatsapp.provider,
      phone:
        partial.whatsapp?.phone !== undefined
          ? String(partial.whatsapp.phone).replace(/[^\d+]/g, "")
          : current.whatsapp.phone,
      apiKey:
        partial.whatsapp?.apiKey !== undefined
          ? String(partial.whatsapp.apiKey).trim()
          : current.whatsapp.apiKey,
    },
    vapid: getSharedVapid(),
  };

  writeJson(profileFile(safeId, "config.json"), next);
  return next;
}

export function getTasksStore(profileId = "abyan") {
  return readJson(profileFile(profileId, "tasks.json"), {
    lastSyncAt: null,
    lastSyncError: null,
    items: [],
  });
}

export function saveTasksStore(profileId = "abyan", store) {
  writeJson(profileFile(profileId, "tasks.json"), store);
  return store;
}

export function getSubscriptions(profileId = "abyan") {
  return readJson(profileFile(profileId, "subscriptions.json"), []);
}

export function saveSubscriptions(profileId = "abyan", subs) {
  writeJson(profileFile(profileId, "subscriptions.json"), subs);
  return subs;
}

export function addSubscription(profileId = "abyan", sub) {
  if (!sub || !sub.endpoint) return getSubscriptions(profileId);
  const subs = getSubscriptions(profileId);
  const idx = subs.findIndex((s) => s.endpoint === sub.endpoint);
  if (idx >= 0) {
    subs[idx] = sub;
  } else {
    subs.push(sub);
  }
  return saveSubscriptions(profileId, subs);
}

export function removeSubscription(profileId = "abyan", endpoint) {
  const subs = getSubscriptions(profileId).filter((s) => s.endpoint !== endpoint);
  return saveSubscriptions(profileId, subs);
}

export function getLogs(profileId = "abyan") {
  return readJson(profileFile(profileId, "logs.json"), []);
}

export function appendLog(profileId = "abyan", entry) {
  const logs = getLogs(profileId);
  logs.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  const trimmed = logs.slice(0, 100);
  writeJson(profileFile(profileId, "logs.json"), trimmed);
  return trimmed[0];
}

export function getProfileSummaries() {
  const now = Date.now();
  return PROFILES.map((p) => {
    const cfg = getConfig(p.id);
    const store = getTasksStore(p.id);
    const items = Array.isArray(store.items) ? store.items : [];
    const upcomingCount = items.filter(
      (t) => !t.completed && new Date(t.dueAt).getTime() > now
    ).length;
    return {
      id: p.id,
      name: p.name,
      upcomingCount,
      totalCount: items.length,
      hasIcs: Boolean(cfg.icsUrl && cfg.icsUrl.trim()),
    };
  });
}
