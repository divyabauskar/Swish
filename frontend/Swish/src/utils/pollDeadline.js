export const DEADLINE_PRESETS = [
  { value: "1h", label: "1 hour", ms: 60 * 60 * 1000 },
  { value: "24h", label: "24 hours", ms: 24 * 60 * 60 * 1000 },
  { value: "3d", label: "3 days", ms: 3 * 24 * 60 * 60 * 1000 },
  { value: "7d", label: "7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { value: "custom", label: "Custom date & time", ms: null },
  { value: "none", label: "No deadline (keep poll open forever)", ms: null },
];

export function combineLocalDateAndTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const dateParts = String(dateStr).split("-").map(Number);
  const timeParts = String(timeStr).split(":").map(Number);
  if (dateParts.length !== 3 || timeParts.length < 2) return null;
  const [yr, mo, dy] = dateParts;
  const [hr, min] = timeParts;
  if ([yr, mo, dy, hr, min].some(Number.isNaN)) return null;
  const local = new Date(yr, mo - 1, dy, hr, min, 0, 0);
  return Number.isNaN(local.getTime()) ? null : local;
}

export function getTodayLocalDateStr(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const yr = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${yr}-${mo}-${day}`;
}

export function toLocalDateKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (!value || Number.isNaN(d.getTime())) return "";
  const yr = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${yr}-${mo}-${day}`;
}

export function computePreviewDeadline(preset, customDate, customTime, nowMs = Date.now()) {
  if (preset === "none") return null;
  if (preset === "custom") {
    return combineLocalDateAndTime(customDate, customTime);
  }
  const found = DEADLINE_PRESETS.find((item) => item.value === preset);
  if (!found || !found.ms) return null;
  return new Date(nowMs + found.ms);
}

export function formatRemainingDuration(targetDate, nowMs = Date.now()) {
  const diff = new Date(targetDate).getTime() - nowMs;
  if (diff <= 0) return "";
  const totalMinutes = Math.floor(diff / 60000);
  if (totalMinutes < 1) return "less than 1m";
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

export function getPollStatusDisplay(poll, nowMs = Date.now()) {
  if (!poll) {
    return { code: "unknown", isClosed: false, label: "" };
  }
  const deadlineMs = poll.deadline ? new Date(poll.deadline).getTime() : null;
  const isExpired = Boolean(
    poll.closed === true ||
      poll.isExpired === true ||
      (deadlineMs !== null && !Number.isNaN(deadlineMs) && nowMs >= deadlineMs)
  );

  if (isExpired) {
    return { code: "closed", isClosed: true, label: "Voting closed" };
  }
  if (!poll.deadline) {
    return { code: "no_deadline", isClosed: false, label: "Open – no deadline" };
  }
  const rem = formatRemainingDuration(poll.deadline, nowMs);
  return {
    code: "active",
    isClosed: false,
    label: rem ? `Voting closes in ${rem}` : "Voting closed",
  };
}

export function formatLocalDate(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatLocalTime(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatLocalDateTime(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
