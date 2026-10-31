const config = require("../../config/digestConfig");
const { getNewestReadyWindow } = require("./windows");
const {
  checkPostEligibility,
  countValidReactions,
  deriveSnippet,
  rankAndFilterPosts,
} = require("./scoring");
const { rankDepartments } = require("./departments");

// Live revalidation cache
let liveCache = {
  weekKey: null,
  data: null,
  expiresAt: 0,
};

let pendingPromise = null;

// Clear cache
function invalidateLiveDigest() {
  liveCache = {
    weekKey: null,
    data: null,
    expiresAt: 0,
  };
  pendingPromise = null;
}

// Revalidate with frozen settings
async function revalidateDigest(digestDoc, window, dataAccess) {
  if (!digestDoc) return null;

  const {
    weekKey,
    measureHours,
    thresholdsUsed,
    qualifiedAuthors = 0,
    postsSectionHidden = false,
    candidates = [],
    departments = [],
    configSnapshot = {},
  } = digestDoc;

  const minLikers = thresholdsUsed?.minLikers ?? config.MIN_LIKERS_FLOOR;
  const minScore = thresholdsUsed?.minScore ?? 0;
  const topPostsLimit = configSnapshot.TOP_POSTS ?? config.TOP_POSTS;
  const snippetLength = configSnapshot.SNIPPET_LENGTH ?? config.SNIPPET_LENGTH;
  const topDeptLimit = configSnapshot.TOP_DEPARTMENTS ?? config.TOP_DEPARTMENTS;
  const minDeptActive = configSnapshot.MIN_DEPT_ACTIVE ?? config.MIN_DEPT_ACTIVE;
  const zVal = configSnapshot.Z ?? config.Z;

  // Check candidate posts
  let campusTop = [];

  if (!postsSectionHidden && Array.isArray(candidates) && candidates.length > 0) {
    const candidateIds = candidates.map((c) => c.postId).filter(Boolean);
    const livePostData = await dataAccess.getLivePostsByIds(
      candidateIds,
      digestDoc.windowStart,
      digestDoc.windowEnd
    );
    const { posts = [], activeUserIds = new Set(), authorRoleMap = {}, authorDeptMap = {} } =
      livePostData || {};

    const survivingScored = [];

    for (const post of posts) {
      const eligibility = checkPostEligibility(
        post,
        digestDoc.windowStart,
        digestDoc.windowEnd,
        activeUserIds,
        authorRoleMap
      );
      if (!eligibility.eligible) {
        continue;
      }

      const { L, C, score } = countValidReactions(post, measureHours, activeUserIds);

      if (L < minLikers || score < minScore) {
        continue;
      }

      const authorIdStr = post.authorId ? post.authorId.toString() : "";
      const authorDept = post.authorDept || authorDeptMap[authorIdStr] || "";
      const snippet = deriveSnippet(post.caption || post.title || "", snippetLength);

      survivingScored.push({
        postId: post._id ? post._id.toString() : post.postId,
        authorId: authorIdStr,
        title: post.title || "",
        snippet,
        authorName: post.authorName || "Campus User",
        authorDept,
        likes: L,
        comments: C,
        score,
        createdAt: post.createdAt,
      });
    }

    survivingScored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.likes !== a.likes) return b.likes - a.likes;
      const timeA = new Date(a.createdAt).getTime();
      const timeB = new Date(b.createdAt).getTime();
      if (timeB !== timeA) return timeB - timeA;
      return String(a.postId).localeCompare(String(b.postId));
    });

    const seenAuthors = new Set();
    const filteredSurvivors = [];
    for (const p of survivingScored) {
      if (seenAuthors.has(p.authorId)) continue;
      seenAuthors.add(p.authorId);
      filteredSurvivors.push(p);
    }

    campusTop = filteredSurvivors.slice(0, topPostsLimit);

    // Full window fallback
    if (campusTop.length < topPostsLimit && qualifiedAuthors > candidates.length) {
      const fullWindowData = await dataAccess.getEligiblePostsData(
        digestDoc.windowStart,
        digestDoc.windowEnd
      );
      const allPosts = fullWindowData?.posts || [];
      const allActiveUsers = fullWindowData?.activeUserIds || new Set();
      const allAuthorRoles = fullWindowData?.authorRoleMap || {};
      const allAuthorDepts = fullWindowData?.authorDeptMap || {};

      const fullScored = [];
      for (const p of allPosts) {
        const check = checkPostEligibility(
          p,
          digestDoc.windowStart,
          digestDoc.windowEnd,
          allActiveUsers,
          allAuthorRoles
        );
        if (!check.eligible) continue;

        const { L, C, score } = countValidReactions(p, measureHours, allActiveUsers);
        if (L < minLikers || score < minScore) continue;

        const aId = p.authorId ? p.authorId.toString() : "";
        const aDept = p.authorDept || allAuthorDepts[aId] || "";
        const snip = deriveSnippet(p.caption || p.title || "", snippetLength);

        fullScored.push({
          postId: p._id ? p._id.toString() : p.postId,
          authorId: aId,
          title: p.title || "",
          snippet: snip,
          authorName: p.authorName || "Campus User",
          authorDept: aDept,
          likes: L,
          comments: C,
          score,
          createdAt: p.createdAt,
        });
      }

      fullScored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.likes !== a.likes) return b.likes - a.likes;
        const timeA = new Date(a.createdAt).getTime();
        const timeB = new Date(b.createdAt).getTime();
        if (timeB !== timeA) return timeB - timeA;
        return String(a.postId).localeCompare(String(b.postId));
      });

      const fallbackAuthors = new Set();
      const fallbackList = [];
      for (const p of fullScored) {
        if (fallbackAuthors.has(p.authorId)) continue;
        fallbackAuthors.add(p.authorId);
        fallbackList.push(p);
      }
      campusTop = fallbackList.slice(0, topPostsLimit);
    }
  }

  // Winning department
  let winningDepartment = null;

  if (Array.isArray(departments) && departments.length > 0) {
    const savedDeptNames = departments.map((d) => d.name).filter(Boolean);
    const liveDeptData = await dataAccess.getLiveDepartmentsData(
      savedDeptNames,
      digestDoc.windowStart,
      digestDoc.windowEnd
    );
    const { liveStats = [], liveCampusFlagRate = 0 } = liveDeptData || {};

    const savedRegisteredMap = new Map(departments.map((d) => [d.name, d.registered]));

    const mergedStats = liveStats.map((st) => ({
      name: st.name,
      registered: savedRegisteredMap.get(st.name) || st.registered || 0,
      cleanActive: st.cleanActive,
      totalPosts: st.totalPosts,
      flaggedPosts: st.flaggedPosts,
    }));

    const rankedSurvivors = rankDepartments(
      mergedStats,
      digestDoc.diagnostics?.totalRegisteredStudents || 0,
      liveCampusFlagRate,
      {
        minDeptActive,
        // Already qualified registered share at build time
        minDeptShare: 0,
        topDepartments: topDeptLimit,
        z: zVal,
      }
    );

    if (rankedSurvivors.length > 0) {
      const topDept = rankedSurvivors[0];
      winningDepartment = {
        name: topDept.name,
        registered: topDept.registered,
        cleanActive: topDept.cleanActive,
        rate: topDept.rate,
      };
    }
  }

  if (campusTop.length === 0 && !winningDepartment) {
    return null;
  }

  return {
    weekKey,
    weekLabel: window.weekLabel,
    measureHours,
    campusTop: campusTop.map((p) => ({
      postId: p.postId,
      title: p.title,
      snippet: p.snippet,
      authorName: p.authorName,
      authorDept: p.authorDept,
      likes: p.likes,
      comments: p.comments,
    })),
    winningDepartment,
  };
}

// Fetch cached live digest
async function getLiveDigest(dataAccess, now = new Date()) {
  const readyWindow = getNewestReadyWindow(now);
  const currentTime = Date.now();

  if (
    liveCache.weekKey === readyWindow.weekKey &&
    liveCache.expiresAt > currentTime
  ) {
    return liveCache.data;
  }

  if (pendingPromise) {
    return await pendingPromise;
  }

  pendingPromise = (async () => {
    try {
      const digestDoc = await dataAccess.getDigestByWeekKey(readyWindow.weekKey);
      if (!digestDoc) {
        console.warn(`[CampusPulse] No digest document found for ready weekKey ${readyWindow.weekKey}`);
        return null;
      }

      const revalidated = await revalidateDigest(digestDoc, readyWindow, dataAccess);

      liveCache = {
        weekKey: readyWindow.weekKey,
        data: revalidated,
        expiresAt: Date.now() + config.LIVE_TTL_MS,
      };

      return revalidated;
    } finally {
      pendingPromise = null;
    }
  })();

  return await pendingPromise;
}

module.exports = {
  invalidateLiveDigest,
  revalidateDigest,
  getLiveDigest,
};
