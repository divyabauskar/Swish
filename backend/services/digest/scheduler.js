const cron = require("node-cron");
const config = require("../../config/digestConfig");
const { getCatchupWindows } = require("./windows");
const { buildDigest } = require("./builder");

let isRunning = false;

// Catch up missing digests
async function ensureAllDigests(dataAccess, now = new Date()) {
  if (isRunning) {
    return;
  }

  const status = config.isDigestOperational();
  if (!status.operational) {
    return;
  }

  isRunning = true;
  try {
    const existingWeekKeys = await dataAccess.getAllDigestWeekKeys();
    const missingWindows = getCatchupWindows(
      now,
      config.FIRST_WINDOW_START,
      existingWeekKeys,
      config.MAX_CATCHUP
    );

    for (const win of missingWindows) {
      try {
        console.log(`[CampusPulse] Building digest for weekKey: ${win.weekKey}`);
        await buildDigest(win, dataAccess);
      } catch (err) {
        if (err.code === 11000) {
          // Concurrent insert race
          console.log(`[CampusPulse] Digest for ${win.weekKey} already exists (E11000)`);
        } else {
          console.error(`[CampusPulse] Failed to build digest for ${win.weekKey}:`, err.message);
        }
      }
    }
  } catch (err) {
    console.error("[CampusPulse] Error in ensureAllDigests:", err.message);
  } finally {
    isRunning = false;
  }
}

// Start background scheduler
function startDigestScheduler(dataAccess) {
  const status = config.isDigestOperational();
  if (!status.operational) {
    console.warn(`[CampusPulse] Scheduler not started: ${status.reason}`);
    return null;
  }

  // Catch up on start
  setImmediate(() => {
    ensureAllDigests(dataAccess).catch((err) => {
      console.error("[CampusPulse] Background startup catchup failed:", err.message);
    });
  });

  // Hourly cron
  const task = cron.schedule(
    config.DIGEST_CRON,
    () => {
      ensureAllDigests(dataAccess).catch((err) => {
        console.error("[CampusPulse] Scheduled digest run failed:", err.message);
      });
    },
    { timezone: config.TZ }
  );

  return task;
}

module.exports = {
  ensureAllDigests,
  startDigestScheduler,
};
