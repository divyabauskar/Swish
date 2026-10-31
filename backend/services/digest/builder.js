const config = require("../../config/digestConfig");
const { getCalibrationWindows } = require("./windows");
const { computeMeasuringPeriod } = require("./calibration");
const {
  checkPostEligibility,
  countValidReactions,
  computeWeeklyBar,
  rankAndFilterPosts,
  deriveSnippet,
} = require("./scoring");
const { rankDepartments } = require("./departments");

// Build weekly digest
async function buildDigest(window, dataAccess, options = {}) {
  const { windowStart, windowEnd, weekKey } = window;
  const firstWindowStart = options.firstWindowStart || config.FIRST_WINDOW_START;

  // Calibration
  const calWindows = getCalibrationWindows(
    window,
    config.CALIBRATION_WEEKS,
    firstWindowStart
  );

  let calibrationAges = [];
  if (calWindows.length > 0 && typeof dataAccess.getHistoricalReactionAges === "function") {
    calibrationAges = await dataAccess.getHistoricalReactionAges(
      calWindows,
      config.CALIBRATION_MAX_AGE_HOURS
    );
  }

  const { measureHours, sampleSize, usedFallback, coverage } = computeMeasuringPeriod(
    calibrationAges,
    {
      minReactionsSample: config.MIN_REACTIONS_SAMPLE,
      measurePercentile: config.MEASURE_PERCENTILE,
      measureRoundHours: config.MEASURE_ROUND_HOURS,
      minMeasureHours: config.MIN_MEASURE_HOURS,
      maxMeasureHours: config.MAX_MEASURE_HOURS,
    }
  );

  // Score posts
  const rawPostsData = await dataAccess.getEligiblePostsData(windowStart, windowEnd);
  const { posts = [], activeUserIds = new Set(), authorRoleMap = {}, authorDeptMap = {} } =
    rawPostsData || {};

  let integrityExcludedCount = 0;
  let totalDiscardedNegativeAges = 0;
  const eligiblePosts = [];

  for (const post of posts) {
    const check = checkPostEligibility(
      post,
      windowStart,
      windowEnd,
      activeUserIds,
      authorRoleMap
    );
    if (!check.eligible) {
      if (check.reason === "integrity_excluded") {
        integrityExcludedCount++;
      }
      continue;
    }
    eligiblePosts.push(post);
  }

  const scoredPosts = [];
  for (const post of eligiblePosts) {
    const { L, C, score, discardedNegativeAges } = countValidReactions(
      post,
      measureHours,
      activeUserIds
    );
    totalDiscardedNegativeAges += discardedNegativeAges;

    const authorIdStr = post.authorId ? post.authorId.toString() : "";
    const authorDept = post.authorDept || authorDeptMap[authorIdStr] || "";
    const snippet = deriveSnippet(post.caption || post.title || "");

    scoredPosts.push({
      postId: post._id ? post._id.toString() : post.postId,
      authorId: authorIdStr,
      title: post.title || "",
      snippet,
      authorName: post.authorName || "Campus User",
      authorDept,
      L,
      C,
      score,
      createdAt: post.createdAt,
    });
  }

  const { medianL, medianScore, minLikers, minScore, floorDecidedBar } =
    computeWeeklyBar(scoredPosts);

  const { thinWeek, postsSectionHidden, qualifiedAuthors, candidates } = rankAndFilterPosts(
    scoredPosts,
    minLikers,
    minScore,
    {
      candidateLimit: config.CANDIDATE_POSTS,
      minEligiblePosts: config.MIN_ELIGIBLE_POSTS,
    }
  );

  // Winning department
  const deptData = await dataAccess.getDepartmentParticipationData(windowStart, windowEnd);
  const {
    departmentStats = [],
    totalRegisteredStudents = 0,
    campusFlagRate = 0,
  } = deptData || {};

  const winningDepartments = rankDepartments(
    departmentStats,
    totalRegisteredStudents,
    campusFlagRate,
    {
      minDeptActive: config.MIN_DEPT_ACTIVE,
      minDeptShare: config.MIN_DEPT_SHARE,
      topDepartments: config.TOP_DEPARTMENTS,
      z: config.Z,
    }
  );

  const diagnostics = {
    eligiblePosts: eligiblePosts.length,
    medianL,
    floorDecidedBar,
    integrityExcluded: integrityExcludedCount,
    discardedNegativeAges: totalDiscardedNegativeAges,
    totalRegisteredStudents,
  };

  const configSnapshot = {
    COMMENT_WEIGHT: config.COMMENT_WEIGHT,
    MIN_LIKERS_FLOOR: config.MIN_LIKERS_FLOOR,
    BAR_PERCENTILE: config.BAR_PERCENTILE,
    MIN_ELIGIBLE_POSTS: config.MIN_ELIGIBLE_POSTS,
    TOP_POSTS: config.TOP_POSTS,
    CANDIDATE_POSTS: config.CANDIDATE_POSTS,
    TOP_DEPARTMENTS: config.TOP_DEPARTMENTS,
    MIN_DEPT_ACTIVE: config.MIN_DEPT_ACTIVE,
    MIN_DEPT_SHARE: config.MIN_DEPT_SHARE,
    Z: config.Z,
    SNIPPET_LENGTH: config.SNIPPET_LENGTH,
    CAMPUS_POST_ROLES: config.CAMPUS_POST_ROLES,
    MIN_MEASURE_HOURS: config.MIN_MEASURE_HOURS,
    MAX_MEASURE_HOURS: config.MAX_MEASURE_HOURS,
  };

  const digestDoc = {
    weekKey,
    windowStart,
    windowEnd,
    measureHours,
    sampleSize,
    usedFallback,
    coverage,
    thresholdsUsed: {
      minLikers,
      minScore,
      campusFlagRate,
    },
    qualifiedAuthors,
    postsSectionHidden,
    thinWeek,
    candidates,
    departments: winningDepartments.map((d) => ({
      name: d.name,
      registered: d.registered,
      cleanActive: d.cleanActive,
      rate: d.rate,
      totalPosts: d.totalPosts,
      flaggedPosts: d.flaggedPosts,
    })),
    diagnostics,
    configSnapshot,
    generatedAt: new Date(),
  };

  // Save digest
  if (!options.dryRun && typeof dataAccess.saveDigest === "function") {
    await dataAccess.saveDigest(digestDoc, { overwrite: !!options.overwrite });
  }

  return digestDoc;
}

module.exports = {
  buildDigest,
};
