import { parseIcalFeed } from "./ical.js";
import {
  PROFILES,
  appendLog,
  getConfig,
  getProfileName,
  getSubscriptions,
  getTasksStore,
  saveTasksStore,
} from "./store.js";
import {
  formatReminderEmail,
  formatReminderMessage,
  formatWibDate,
  sendEmail,
  sendWebPush,
  sendWhatsApp,
} from "./notifier.js";

const MILESTONE_LABELS = {
  72: "H-3",
  24: "H-1",
  3: "3 Jam",
};

const syncInFlightByProfile = new Map();
let schedulerTimer = null;

export async function syncMoodleTasks(profileId = "abyan") {
  if (syncInFlightByProfile.has(profileId)) {
    return syncInFlightByProfile.get(profileId);
  }

  const job = (async () => {
    const config = getConfig(profileId);
    const store = getTasksStore(profileId);
    const url = (config.icsUrl || "").trim();

    if (!url) {
      const manualTasks = (store.items || []).filter((t) => t.source === "manual");
      const updated = {
        lastSyncAt: null,
        lastSyncError: null,
        items: manualTasks,
      };
      saveTasksStore(profileId, updated);
      return updated;
    }

    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Tenggat-Polibatam-Reminder/1.0",
          Accept: "text/calendar, text/plain, */*",
        },
        signal: AbortSignal.timeout(20000),
      });

      if (!res.ok) {
        throw new Error(`Server mengembalikan HTTP ${res.status}`);
      }

      const icsText = await res.text();
      const parsedEvents = parseIcalFeed(icsText);

      const existingByUid = new Map(
        (store.items || [])
          .filter((t) => t.source === "moodle" && t.uid)
          .map((t) => [t.uid, t])
      );
      const manualTasks = (store.items || []).filter((t) => t.source === "manual");

      const syncedMoodleTasks = parsedEvents.map((ev) => {
        const prev = existingByUid.get(ev.uid);
        const deadlineExtended =
          prev && new Date(ev.dueAt).getTime() > new Date(prev.dueAt).getTime();

        return {
          id: prev?.id || `moodle-${Buffer.from(ev.uid).toString("base64url").slice(0, 16)}`,
          uid: ev.uid,
          source: "moodle",
          title: ev.title,
          rawSummary: ev.rawSummary,
          course: ev.course,
          description: ev.description,
          links: ev.links,
          dueAt: ev.dueAt,
          completed: prev?.completed ?? false,
          notifiedMilestones: deadlineExtended ? [] : prev?.notifiedMilestones ?? [],
          updatedAt: new Date().toISOString(),
        };
      });

      const merged = [...syncedMoodleTasks, ...manualTasks].sort(
        (a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime()
      );

      const nextStore = {
        lastSyncAt: new Date().toISOString(),
        lastSyncError: null,
        items: merged,
      };
      saveTasksStore(profileId, nextStore);
      return nextStore;
    } catch (err) {
      const nextStore = {
        ...store,
        lastSyncAt: new Date().toISOString(),
        lastSyncError: err?.message || "Gagal mengambil data kalender .ics.",
      };
      saveTasksStore(profileId, nextStore);
      return nextStore;
    } finally {
      syncInFlightByProfile.delete(profileId);
    }
  })();

  syncInFlightByProfile.set(profileId, job);
  return job;
}

export async function checkAndNotify(profileId = "abyan") {
  const config = getConfig(profileId);
  const profileName = getProfileName(profileId);
  const store = getTasksStore(profileId);
  const subscriptions = getSubscriptions(profileId);
  const milestones = [...(config.milestonesHours || [72, 24, 3])].sort((a, b) => a - b);

  const nowMs = Date.now();
  let changed = false;

  for (const task of store.items || []) {
    if (task.completed) continue;
    const dueMs = new Date(task.dueAt).getTime();
    if (Number.isNaN(dueMs) || dueMs <= nowMs) continue;

    const hoursLeft = (dueMs - nowMs) / 3600000;
    const sentList = Array.isArray(task.notifiedMilestones) ? task.notifiedMilestones : [];

    const dueMilestones = milestones.filter((m) => hoursLeft <= m);
    if (dueMilestones.length === 0) continue;

    const mostUrgent = dueMilestones[0];
    if (sentList.includes(mostUrgent)) continue;

    const label = MILESTONE_LABELS[mostUrgent] || `${mostUrgent} Jam`;
    const message = formatReminderMessage(task, label, profileName);

    if (config.email?.enabled) {
      try {
        const emailPayload = formatReminderEmail(task, label, profileName);
        const emailRes = await sendEmail(config, emailPayload);
        if (!emailRes.skipped) {
          appendLog(profileId, {
            channel: "email",
            milestone: label,
            taskTitle: task.title,
            status: emailRes.ok ? "sent" : "failed",
            detail: emailRes.detail,
          });
        }
      } catch (err) {
        appendLog(profileId, {
          channel: "email",
          milestone: label,
          taskTitle: task.title,
          status: "failed",
          detail: err?.message || "Error tak terduga saat kirim Email.",
        });
      }
    }

    if (config.whatsapp?.provider && config.whatsapp.provider !== "none") {
      try {
        const waRes = await sendWhatsApp(config, message);
        if (!waRes.skipped) {
          appendLog(profileId, {
            channel: "whatsapp",
            milestone: label,
            taskTitle: task.title,
            status: waRes.ok ? "sent" : "failed",
            detail: waRes.detail,
          });
        }
      } catch (err) {
        appendLog(profileId, {
          channel: "whatsapp",
          milestone: label,
          taskTitle: task.title,
          status: "failed",
          detail: err?.message || "Error tak terduga saat kirim WhatsApp.",
        });
      }
    }

    if (subscriptions.length > 0) {
      try {
        const pushRes = await sendWebPush(profileId, config, subscriptions, {
          title: `[${profileName}] Pengingat ${label}: ${task.course || "Tugas"}`,
          body: `${task.title} (Batas: ${formatWibDate(task.dueAt)})`,
          url: `/?user=${profileId}`,
          tag: `${profileId}-${task.id}-${mostUrgent}`,
        });
        if (!pushRes.skipped) {
          appendLog(profileId, {
            channel: "push",
            milestone: label,
            taskTitle: task.title,
            status: pushRes.ok ? "sent" : "failed",
            detail: pushRes.detail,
          });
        }
      } catch (err) {
        appendLog(profileId, {
          channel: "push",
          milestone: label,
          taskTitle: task.title,
          status: "failed",
          detail: err?.message || "Error tak terduga saat kirim Web Push.",
        });
      }
    }

    task.notifiedMilestones = [...new Set([...sentList, ...dueMilestones])];
    changed = true;
  }

  if (changed) {
    saveTasksStore(profileId, store);
  }
}

export async function syncAllProfiles() {
  for (const p of PROFILES) {
    await syncMoodleTasks(p.id);
  }
}

export async function checkAllProfiles() {
  for (const p of PROFILES) {
    await checkAndNotify(p.id);
  }
}

export function startScheduler() {
  if (schedulerTimer) clearInterval(schedulerTimer);

  schedulerTimer = setInterval(async () => {
    const nowMs = Date.now();
    for (const p of PROFILES) {
      const cfg = getConfig(p.id);
      const store = getTasksStore(p.id);
      const intervalMs = Math.max(5, Number(cfg.syncIntervalMinutes) || 15) * 60 * 1000;
      const lastSyncMs = store.lastSyncAt ? new Date(store.lastSyncAt).getTime() : 0;

      if (cfg.icsUrl && (!lastSyncMs || nowMs - lastSyncMs >= intervalMs)) {
        await syncMoodleTasks(p.id).catch(() => {});
      }
      await checkAndNotify(p.id).catch(() => {});
    }
  }, 60 * 1000);
}
