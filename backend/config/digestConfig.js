// Digest configuration

// Weekly window
const TZ = "Asia/Kolkata";
const WINDOW_DAYS = 7;
// 48h settling period before building
const SETTLE_HOURS = 48;
const CALIBRATION_WEEKS = 4;
const CALIBRATION_MAX_AGE_HOURS = 168;

// Measuring period
const MEASURE_PERCENTILE = 0.9;
const MEASURE_ROUND_HOURS = 12;
const MIN_MEASURE_HOURS = 24;
const MAX_MEASURE_HOURS = 48;
const MIN_REACTIONS_SAMPLE = 100;

// Scoring and bars
const COMMENT_WEIGHT = 2;
// At least two other people
const MIN_LIKERS_FLOOR = 2;
// Lower median so bar matches specification
const BAR_PERCENTILE = 0.5;
const MIN_ELIGIBLE_POSTS = 8;
const TOP_POSTS = 3;
const CANDIDATE_POSTS = 10;

// Department ranking
const TOP_DEPARTMENTS = 3;
const MIN_DEPT_ACTIVE = 3;
const MIN_DEPT_SHARE = 0.05;
const Z = 1.96;

// Display and roles
const SNIPPET_LENGTH = 160;
const CAMPUS_POST_ROLES = ["student"];

// Scheduling and cache
const MAX_CATCHUP = 8;
const LIVE_TTL_MS = 60000;
const DIGEST_CRON = "5 * * * *";

// Environment settings
const FIRST_WINDOW_START = process.env.DIGEST_FIRST_WINDOW_START;
const DIGEST_ENABLED = process.env.DIGEST_ENABLED !== "false";

// Startup validation
if (!(MIN_MEASURE_HOURS <= MAX_MEASURE_HOURS && MAX_MEASURE_HOURS <= SETTLE_HOURS)) {
  throw new Error(
    `Invalid digest configuration: MIN_MEASURE_HOURS (${MIN_MEASURE_HOURS}) <= MAX_MEASURE_HOURS (${MAX_MEASURE_HOURS}) <= SETTLE_HOURS (${SETTLE_HOURS}) must hold.`
  );
}

// Validate start date
function validateFirstWindowStart(str) {
  if (!str || typeof str !== "string") {
    return { valid: false, reason: "DIGEST_FIRST_WINDOW_START is missing or not a string." };
  }

  // Must have explicit +05:30 offset and be midnight 00:00:00
  const isoRegex = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.000)?\+05:30$/;
  const match = str.trim().match(isoRegex);
  if (!match) {
    return {
      valid: false,
      reason: `DIGEST_FIRST_WINDOW_START ("${str}") must be an ISO-8601 string with explicit +05:30 offset at 00:00:00 (e.g. 2026-10-03T00:00:00+05:30).`,
    };
  }

  const parsed = new Date(str.trim());
  if (isNaN(parsed.getTime())) {
    return { valid: false, reason: `DIGEST_FIRST_WINDOW_START ("${str}") cannot be parsed as a Date.` };
  }

  // Shift UTC by 5.5 hours to read as IST calendar
  const istShifted = new Date(parsed.getTime() + 5.5 * 3600 * 1000);
  if (istShifted.getUTCDay() !== 6) {
    return {
      valid: false,
      reason: `DIGEST_FIRST_WINDOW_START ("${str}") is not a Saturday in IST (Asia/Kolkata).`,
    };
  }

  if (istShifted.getUTCHours() !== 0 || istShifted.getUTCMinutes() !== 0 || istShifted.getUTCSeconds() !== 0) {
    return {
      valid: false,
      reason: `DIGEST_FIRST_WINDOW_START ("${str}") is not midnight 00:00:00 in IST.`,
    };
  }

  return { valid: true, date: parsed };
}

// Check operational status
function isDigestOperational() {
  if (!DIGEST_ENABLED) {
    return { operational: false, reason: "DIGEST_ENABLED is false" };
  }
  const check = validateFirstWindowStart(FIRST_WINDOW_START);
  if (!check.valid) {
    return { operational: false, reason: check.reason };
  }
  return { operational: true, startDate: check.date };
}

module.exports = {
  TZ,
  WINDOW_DAYS,
  SETTLE_HOURS,
  CALIBRATION_WEEKS,
  CALIBRATION_MAX_AGE_HOURS,
  MEASURE_PERCENTILE,
  MEASURE_ROUND_HOURS,
  MIN_MEASURE_HOURS,
  MAX_MEASURE_HOURS,
  MIN_REACTIONS_SAMPLE,
  COMMENT_WEIGHT,
  MIN_LIKERS_FLOOR,
  BAR_PERCENTILE,
  MIN_ELIGIBLE_POSTS,
  TOP_POSTS,
  CANDIDATE_POSTS,
  TOP_DEPARTMENTS,
  MIN_DEPT_ACTIVE,
  MIN_DEPT_SHARE,
  Z,
  SNIPPET_LENGTH,
  CAMPUS_POST_ROLES,
  MAX_CATCHUP,
  LIVE_TTL_MS,
  DIGEST_CRON,
  FIRST_WINDOW_START,
  DIGEST_ENABLED,
  validateFirstWindowStart,
  isDigestOperational,
};
