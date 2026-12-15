/**
 * Clean RFC-5545 iCal parser tailored for Moodle .ics feeds.
 */

function decodeHtmlEntities(str) {
  if (!str) return "";
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/\u00a0/g, " ");
}

function unescapeIcalText(str) {
  if (!str) return "";
  return str
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function cleanText(str) {
  return decodeHtmlEntities(unescapeIcalText(str)).trim();
}

function cleanSummary(rawSummary) {
  const decoded = cleanText(rawSummary);
  return decoded
    .replace(/\s+(is due|harus dikumpulkan|jatuh tempo)$/i, "")
    .trim();
}

function parseIcalDate(value) {
  if (!value) return null;
  const trimmed = value.trim();

  // Format: YYYYMMDDTHHMMSSZ (UTC)
  const utcMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i.exec(trimmed);
  if (utcMatch) {
    const [, y, m, d, hh, mm, ss] = utcMatch;
    return new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}Z`).toISOString();
  }

  // Format: YYYYMMDDTHHMMSS (floating local time, treat as WIB +07:00)
  const localMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(trimmed);
  if (localMatch) {
    const [, y, m, d, hh, mm, ss] = localMatch;
    return new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`).toISOString();
  }

  // Format: YYYYMMDD (all-day event, end of day WIB)
  const dateOnlyMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch;
    return new Date(`${y}-${m}-${d}T23:59:00+07:00`).toISOString();
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function extractUrls(text) {
  if (!text) return [];
  const matches = text.match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  return [...new Set(matches.map((u) => u.replace(/[.,;]+$/, "")))];
}

export function parseIcalFeed(icsText) {
  if (!icsText || typeof icsText !== "string") {
    throw new Error("Konten iCal kosong atau tidak valid.");
  }
  if (!icsText.includes("BEGIN:VCALENDAR")) {
    throw new Error("Respons bukan format kalender iCal (.ics) yang valid.");
  }

  // Unfold RFC-5545 folded lines (CRLF/LF followed by single space or tab)
  const unfolded = icsText.replace(/\r?\n[ \t]/g, "");
  const lines = unfolded.split(/\r?\n/);

  const events = [];
  let current = null;

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      current = {};
      continue;
    }
    if (line === "END:VEVENT") {
      if (current && current.UID) {
        const dueAt = parseIcalDate(current.DTEND || current.DTSTART);
        if (dueAt) {
          const rawSummary = cleanText(current.SUMMARY || "Tugas Tanpa Judul");
          const description = cleanText(current.DESCRIPTION || "");
          events.push({
            uid: current.UID.trim(),
            rawSummary,
            title: cleanSummary(current.SUMMARY || "Tugas Tanpa Judul"),
            course: cleanText(current.CATEGORIES || "Umum") || "Umum",
            description,
            links: extractUrls(description),
            dueAt,
            lastModified: parseIcalDate(current["LAST-MODIFIED"]) || null,
          });
        }
      }
      current = null;
      continue;
    }

    if (!current) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;

    const rawKey = line.slice(0, colonIdx);
    const val = line.slice(colonIdx + 1);
    const propName = rawKey.split(";")[0].toUpperCase();

    current[propName] = val;
  }

  return events;
}
