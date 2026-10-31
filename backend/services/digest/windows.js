// Window calculations in IST

const {
  SETTLE_HOURS,
  WINDOW_DAYS,
  CALIBRATION_WEEKS,
  MAX_CATCHUP,
} = require("../../config/digestConfig");

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const MS_PER_DAY = 24 * 3600 * 1000;
const MS_PER_WEEK = WINDOW_DAYS * MS_PER_DAY;

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

// Shift to IST
function toISTRepresentation(date) {
  const d = date instanceof Date ? date : new Date(date);
  return new Date(d.getTime() + IST_OFFSET_MS);
}

// Nearest Saturday midnight
function getMostRecentSaturdayIST(date) {
  const istDate = toISTRepresentation(date);
  const day = istDate.getUTCDay();
  const daysSinceSaturday = (day + 1) % 7;

  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth();
  const satDateNum = istDate.getUTCDate() - daysSinceSaturday;

  const satIstMs = Date.UTC(year, month, satDateNum, 0, 0, 0, 0);
  return new Date(satIstMs - IST_OFFSET_MS);
}

// Format weekKey
function formatWeekKey(windowStartDate) {
  const ist = toISTRepresentation(windowStartDate);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Format weekLabel
function formatWeekLabel(windowStartDate, windowEndDate) {
  const startIst = toISTRepresentation(windowStartDate);
  const endInclusiveIst = toISTRepresentation(new Date(windowEndDate.getTime() - MS_PER_DAY));

  const startDay = startIst.getUTCDate();
  const startMonth = MONTH_NAMES[startIst.getUTCMonth()];

  const endDay = endInclusiveIst.getUTCDate();
  const endMonth = MONTH_NAMES[endInclusiveIst.getUTCMonth()];

  return `${startDay} ${startMonth} - ${endDay} ${endMonth}`;
}

// Window descriptor
function createWindowDescriptor(windowStartDate) {
  const windowStart = new Date(windowStartDate.getTime());
  const windowEnd = new Date(windowStart.getTime() + MS_PER_WEEK);
  const weekKey = formatWeekKey(windowStart);
  const weekLabel = formatWeekLabel(windowStart, windowEnd);
  return { windowStart, windowEnd, weekKey, weekLabel };
}

// Ready check with 48h settling
function getNewestReadyWindow(now = new Date(), settleHours = SETTLE_HOURS) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveEndDate = new Date(nowDate.getTime() - settleHours * 3600 * 1000);
  const windowEnd = getMostRecentSaturdayIST(effectiveEndDate);
  const windowStart = new Date(windowEnd.getTime() - MS_PER_WEEK);
  return createWindowDescriptor(windowStart);
}

// Window step
function getPreviousWindow(window) {
  const prevStart = new Date(window.windowStart.getTime() - MS_PER_WEEK);
  return createWindowDescriptor(prevStart);
}

function getNextWindow(window) {
  const nextStart = new Date(window.windowStart.getTime() + MS_PER_WEEK);
  return createWindowDescriptor(nextStart);
}

// Calibration windows
function getCalibrationWindows(
  currentWindow,
  calibrationWeeks = CALIBRATION_WEEKS,
  firstWindowStart = null
) {
  const windows = [];
  let curr = currentWindow;
  const firstStartMs = firstWindowStart ? new Date(firstWindowStart).getTime() : -Infinity;

  for (let i = 0; i < calibrationWeeks; i++) {
    curr = getPreviousWindow(curr);
    if (curr.windowStart.getTime() < firstStartMs) {
      break;
    }
    windows.push(curr);
  }
  return windows;
}

// Catch-up sequence
function getCatchupWindows(
  now = new Date(),
  firstWindowStart,
  existingWeekKeys = new Set(),
  maxCatchup = MAX_CATCHUP
) {
  if (!firstWindowStart) return [];
  const firstStartDate = new Date(firstWindowStart);
  if (isNaN(firstStartDate.getTime())) return [];

  const newestReady = getNewestReadyWindow(now);
  if (newestReady.windowStart.getTime() < firstStartDate.getTime()) {
    return [];
  }

  const collected = [];
  let curr = newestReady;

  while (curr.windowStart.getTime() >= firstStartDate.getTime() && collected.length < maxCatchup) {
    if (!existingWeekKeys.has(curr.weekKey)) {
      collected.push(curr);
    }
    curr = getPreviousWindow(curr);
  }

  return collected.reverse();
}

module.exports = {
  IST_OFFSET_MS,
  toISTRepresentation,
  getMostRecentSaturdayIST,
  formatWeekKey,
  formatWeekLabel,
  createWindowDescriptor,
  getNewestReadyWindow,
  getPreviousWindow,
  getNextWindow,
  getCalibrationWindows,
  getCatchupWindows,
};
