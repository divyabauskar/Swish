#!/usr/bin/env node
// Manual digest runner

require("dotenv").config();
const { connectDB } = require("../config/db");
const dataAccess = require("../services/digest/dataAccess");
const { createWindowDescriptor } = require("../services/digest/windows");
const { buildDigest } = require("../services/digest/builder");

function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    windowStart: null,
    write: false,
    overwrite: false,
  };

  for (const arg of args) {
    if (arg.startsWith("--windowStart=")) {
      options.windowStart = arg.split("=")[1];
    } else if (arg === "--write") {
      options.write = true;
    } else if (arg === "--overwrite") {
      options.overwrite = true;
    }
  }

  return options;
}

async function main() {
  const options = parseArgs();

  if (!options.windowStart || !/^\d{4}-\d{2}-\d{2}$/.test(options.windowStart)) {
    console.error("Error: --windowStart=YYYY-MM-DD is required (e.g. --windowStart=2026-10-10).");
    process.exit(1);
  }

  const startDate = new Date(`${options.windowStart}T00:00:00+05:30`);
  if (isNaN(startDate.getTime())) {
    console.error("Error: Invalid date format for windowStart.");
    process.exit(1);
  }

  const window = createWindowDescriptor(startDate);
  const isDryRun = !options.write;

  console.log("=== Campus Pulse Digest Runner ===");
  console.log(`Window: ${window.weekKey} (${window.weekLabel})`);
  console.log(`Mode: ${isDryRun ? "DRY RUN (Writing nothing)" : options.overwrite ? "WRITE (OVERWRITE)" : "WRITE (INSERT ONLY)"}`);

  await connectDB();

  try {
    const digest = await buildDigest(window, dataAccess, {
      dryRun: isDryRun,
      overwrite: options.overwrite,
    });

    console.log("\n--- Digest Generation Summary ---");
    console.log(`Week Key:           ${digest.weekKey}`);
    console.log(`Measure Hours:      ${digest.measureHours}h (fallback: ${digest.usedFallback})`);
    console.log(`Sample Size:        ${digest.sampleSize} reactions`);
    console.log(`Coverage:           ${digest.coverage !== null ? `${(digest.coverage * 100).toFixed(1)}%` : "N/A"}`);
    console.log(`Min Likers:         ${digest.thresholdsUsed.minLikers}`);
    console.log(`Min Score:          ${digest.thresholdsUsed.minScore}`);
    console.log(`Eligible Posts:     ${digest.diagnostics.eligiblePosts}`);
    console.log(`Qualified Authors:  ${digest.qualifiedAuthors}`);
    console.log(`Thin Week:          ${digest.thinWeek}`);
    console.log(`Posts Hidden:       ${digest.postsSectionHidden}`);
    console.log(`Candidates Stored:  ${digest.candidates.length}`);
    if (digest.candidates.length > 0) {
      console.log(`Candidate Post IDs: ${digest.candidates.map((c) => c.postId).join(", ")}`);
    }
    console.log(`Departments Won:    ${digest.departments.length}`);
    digest.departments.forEach((d, idx) => {
      console.log(`  #${idx + 1} ${d.name}: ${d.cleanActive}/${d.registered} active (${(d.rate * 100).toFixed(1)}%), ${d.flaggedPosts}/${d.totalPosts} flagged`);
    });
    console.log("\nComplete without error. No personal data logged.");
  } catch (err) {
    console.error("Error generating digest:", err.message);
    process.exit(1);
  }

  process.exit(0);
}

if (require.main === module) {
  main();
}

module.exports = { main };
