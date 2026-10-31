const express = require("express");
const config = require("../config/digestConfig");
const { getLiveDigest } = require("../services/digest/revalidation");

// Digest endpoints
function createDigestRouter(dataAccess) {
  const router = express.Router();
  const da = dataAccess || require("../services/digest/dataAccess");

  // Public weekly digest
  router.get("/", async (req, res) => {
    try {
      const status = config.isDigestOperational();
      if (!status.operational) {
        return res.json({ digest: null });
      }

      const liveDigest = await getLiveDigest(da);
      if (!liveDigest) {
        return res.json({ digest: null });
      }

      // Per-user popup flag
      let showPopup = false;
      if (
        req.user?.id &&
        Array.isArray(liveDigest.campusTop) &&
        liveDigest.campusTop.length > 0
      ) {
        const lastSeen = await da.getUserLastSeenWeekKey(req.user.id);
        showPopup = lastSeen !== liveDigest.weekKey;
      }

      return res.json({
        digest: {
          ...liveDigest,
          showPopup,
        },
      });
    } catch (err) {
      console.error("[CampusPulse] Error in GET /explore/digest:", err.message);
      return res.status(500).json({ error: "Failed to load campus pulse digest" });
    }
  });

  // Mark digest seen
  router.post("/seen", async (req, res) => {
    try {
      if (!config.DIGEST_ENABLED) {
        return res.json({ success: true, noop: true });
      }

      const { weekKey } = req.body || {};
      if (!weekKey || typeof weekKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) {
        return res.status(400).json({ error: "Invalid weekKey format. Expected YYYY-MM-DD." });
      }

      const digestDoc = await da.getDigestByWeekKey(weekKey);
      if (!digestDoc) {
        return res.status(404).json({ error: `Digest for weekKey ${weekKey} not found.` });
      }

      if (!req.user?.id) {
        return res.status(401).send("Unauthorized");
      }

      await da.setUserLastSeenWeekKey(req.user.id, weekKey);
      return res.json({ success: true, weekKey });
    } catch (err) {
      console.error("[CampusPulse] Error in POST /explore/digest/seen:", err.message);
      return res.status(500).json({ error: "Failed to record seen digest" });
    }
  });

  return router;
}

module.exports = createDigestRouter;
module.exports.createDigestRouter = createDigestRouter;
