import nodemailer from "nodemailer";
import webpush from "web-push";
import { saveSubscriptions } from "./store.js";

export function formatWibDate(isoString) {
  const d = new Date(isoString);
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d) + " WIB";
}

export function formatReminderMessage(task, milestoneLabel, profileName = "") {
  const dueText = formatWibDate(task.dueAt);
  const ownerTag = profileName ? ` | ${profileName}` : "";
  const linkLine = task.links?.[0] ? `\nLink: ${task.links[0]}` : "";
  return [
    `[Pengingat Tenggat ${milestoneLabel}${ownerTag}]`,
    `Mata Kuliah: ${task.course || "Umum"}`,
    `Tugas: ${task.title}`,
    `Batas Waktu: ${dueText}${linkLine}`,
  ].join("\n");
}

function normalizeWaPhone(phone) {
  let cleaned = String(phone || "").replace(/[^\d]/g, "");
  if (cleaned.startsWith("0")) {
    cleaned = `62${cleaned.slice(1)}`;
  }
  return cleaned;
}

export async function sendWhatsApp(config, message) {
  const wa = config?.whatsapp || {};
  const provider = wa.provider || "none";
  const phone = normalizeWaPhone(wa.phone);
  const apiKey = (wa.apiKey || "").trim();

  if (provider === "none") {
    return { ok: false, skipped: true, detail: "Provider WhatsApp nonaktif." };
  }
  if (!phone || !apiKey) {
    return {
      ok: false,
      skipped: false,
      detail: "Nomor WhatsApp atau API Key belum diisi.",
    };
  }

  if (provider === "callmebot") {
    const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(
      phone
    )}&text=${encodeURIComponent(message)}&apikey=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const body = await res.text();
    if (!res.ok || /error/i.test(body)) {
      return {
        ok: false,
        skipped: false,
        detail: `CallMeBot error (HTTP ${res.status}): ${body.slice(0, 140)}`,
      };
    }
    return { ok: true, skipped: false, detail: "Terkirim via CallMeBot." };
  }

  if (provider === "fonnte") {
    const res = await fetch("https://api.fonnte.com/send", {
      method: "POST",
      headers: {
        Authorization: apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        target: phone,
        message,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (!res.ok || (parsed && parsed.status === false)) {
      return {
        ok: false,
        skipped: false,
        detail: `Fonnte error: ${parsed?.reason || text.slice(0, 140)}`,
      };
    }
    return { ok: true, skipped: false, detail: "Terkirim via Fonnte." };
  }

  return { ok: false, skipped: false, detail: `Provider tidak dikenal: ${provider}` };
}

export async function sendWebPush(profileId, config, subscriptions, payload) {
  if (!Array.isArray(subscriptions) || subscriptions.length === 0) {
    return {
      ok: false,
      skipped: true,
      detail: "Belum ada perangkat browser yang berlangganan push.",
    };
  }

  webpush.setVapidDetails(
    "mailto:tenggat@localhost",
    config.vapid.publicKey,
    config.vapid.privateKey
  );

  const jsonPayload = JSON.stringify(payload);
  let sentCount = 0;
  const errors = [];
  const validSubs = [];

  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(sub, jsonPayload);
      sentCount += 1;
      validSubs.push(sub);
    } catch (err) {
      const code = err?.statusCode;
      if (code === 404 || code === 410) {
        // Subscription expired; drop from storage
        continue;
      }
      validSubs.push(sub);
      errors.push(err?.message || `HTTP ${code || "unknown"}`);
    }
  }

  if (validSubs.length !== subscriptions.length) {
    saveSubscriptions(profileId, validSubs);
  }

  if (sentCount > 0) {
    return {
      ok: true,
      skipped: false,
      detail: `Terkirim ke ${sentCount} perangkat browser.`,
    };
  }

  return {
    ok: false,
    skipped: false,
    detail: errors.join("; ") || "Gagal mengirim Web Push.",
  };
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatReminderEmail(task, milestoneLabel, profileName = "") {
  const course = task.course || "Umum";
  const dueText = formatWibDate(task.dueAt);
  const ownerTag = profileName ? ` | ${profileName}` : "";
  const subject = `[${milestoneLabel}${ownerTag}] ${course}: ${task.title}`;
  const text = formatReminderMessage(task, milestoneLabel, profileName);

  const linksHtml = Array.isArray(task.links) && task.links.length > 0
    ? `<p style="margin:14px 0 0;"><a href="${escapeHtml(task.links[0])}" style="display:inline-block;padding:10px 16px;background:#1D4ED8;color:#FFFFFF;text-decoration:none;border-radius:6px;font-weight:600;">Buka Tugas di Learning</a></p>`
    : "";

  const descHtml = task.description
    ? `<p style="margin:12px 0 0;color:#525860;font-size:14px;white-space:pre-line;">${escapeHtml(task.description.slice(0, 450))}</p>`
    : "";

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#F7F6F2;padding:24px;color:#181A1B;">
      <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D6D3CB;border-top:4px solid #1D4ED8;border-radius:8px;padding:20px;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;text-transform:uppercase;color:#1D4ED8;">Pengingat Tenggat ${escapeHtml(milestoneLabel)}${profileName ? ` (${escapeHtml(profileName)})` : ""}</p>
        <p style="margin:0 0 6px;display:inline-block;padding:2px 8px;background:#EFEDE6;border:1px solid #D6D3CB;border-radius:4px;font-size:12px;font-weight:700;">${escapeHtml(course)}</p>
        <h2 style="margin:8px 0 6px;font-size:18px;line-height:1.35;">${escapeHtml(task.title)}</h2>
        <p style="margin:0;font-size:14px;color:#181A1B;"><strong>Batas Waktu:</strong> ${escapeHtml(dueText)}</p>
        ${descHtml}
        ${linksHtml}
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function sendEmail(config, { subject, text, html }) {
  const email = config?.email || {};
  if (!email.enabled) {
    return { ok: false, skipped: true, detail: "Pengingat email nonaktif." };
  }

  const user = String(email.user || "").trim();
  const pass = String(email.pass || "").replace(/\s+/g, "");
  const to = String(email.to || user).trim();
  const host = String(email.smtpHost || "smtp.gmail.com").trim();
  const port = Number(email.smtpPort) || 465;

  if (!user || !pass) {
    return {
      ok: false,
      skipped: false,
      detail: "Alamat Gmail atau App Password belum diisi.",
    };
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
    });

    await transporter.sendMail({
      from: `"Tenggat Learning" <${user}>`,
      to,
      subject,
      text,
      html,
    });

    return { ok: true, skipped: false, detail: `Email terkirim ke ${to}.` };
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      detail: `Gagal kirim email: ${err?.message || "SMTP error"}`,
    };
  }
}
