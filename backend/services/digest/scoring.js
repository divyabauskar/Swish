const {
  COMMENT_WEIGHT,
  MIN_LIKERS_FLOOR,
  BAR_PERCENTILE,
  MIN_ELIGIBLE_POSTS,
  CANDIDATE_POSTS,
  CAMPUS_POST_ROLES,
  SNIPPET_LENGTH,
} = require("../../config/digestConfig");
const { percentile } = require("./math");

function isAllowedCampusRole(role, allowedRoles = CAMPUS_POST_ROLES) {
  if (!role || typeof role !== "string") return false;
  const normalized = role.trim().toLowerCase();
  return allowedRoles.some((r) => typeof r === "string" && r.trim().toLowerCase() === normalized);
}

function deriveSnippet(text, maxLength = SNIPPET_LENGTH) {
  if (!text || typeof text !== "string") return "";
  const cleaned = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  const slice = cleaned.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace > 0 && lastSpace >= maxLength - 30) {
    return `${slice.slice(0, lastSpace)}...`;
  }
  return `${slice}...`;
}

// Post eligibility
function checkPostEligibility(post, windowStart, windowEnd, activeUserIdsSet, authorRoleMap = {}) {
  if (!post || !post.createdAt) return { eligible: false, reason: "missing_fields" };

  const createdTimeMs = new Date(post.createdAt).getTime();
  const startMs = new Date(windowStart).getTime();
  const endMs = new Date(windowEnd).getTime();

  if (createdTimeMs < startMs || createdTimeMs >= endMs) {
    return { eligible: false, reason: "outside_window" };
  }

  if (post.flagged === true) {
    return { eligible: false, reason: "flagged" };
  }

  if (post.archived === true) {
    return { eligible: false, reason: "archived" };
  }

  const authorIdStr = post.authorId ? post.authorId.toString() : null;
  if (!authorIdStr || !activeUserIdsSet.has(authorIdStr)) {
    return { eligible: false, reason: "author_inactive" };
  }

  const authorRole = post.authorRole || authorRoleMap[authorIdStr] || "";
  if (!isAllowedCampusRole(authorRole)) {
    return { eligible: false, reason: "author_role_disallowed" };
  }

  // Require matching like event
  const likes = Array.isArray(post.likes) ? post.likes : [];
  if (likes.length > 0) {
    const likeEvents = Array.isArray(post.likeEvents) ? post.likeEvents : [];
    const eventUsers = new Set(
      likeEvents
        .map((e) => (e && e.user ? e.user.toString() : null))
        .filter(Boolean)
    );
    for (const liker of likes) {
      const likerStr = liker ? (liker._id ? liker._id.toString() : liker.toString()) : null;
      if (likerStr && !eventUsers.has(likerStr)) {
        return { eligible: false, reason: "integrity_excluded" };
      }
    }
  }

  return { eligible: true };
}

// Count reactions in window
function countValidReactions(post, measureHours, activeUserIdsSet) {
  const postAuthorStr = post.authorId ? post.authorId.toString() : null;
  const postCreatedAtMs = new Date(post.createdAt).getTime();
  const cutoffMs = postCreatedAtMs + measureHours * 3600 * 1000;

  let discardedNegativeAges = 0;

  const distinctLikers = new Set();
  const likeEvents = Array.isArray(post.likeEvents) ? post.likeEvents : [];

  for (const event of likeEvents) {
    if (!event || !event.user || !event.at) continue;
    const uStr = event.user.toString();
    if (uStr === postAuthorStr) continue;
    if (!activeUserIdsSet.has(uStr)) continue;

    const eventAtMs = new Date(event.at).getTime();
    const ageHours = (eventAtMs - postCreatedAtMs) / (3600 * 1000);

    if (ageHours < 0) {
      discardedNegativeAges++;
      continue;
    }

    if (eventAtMs <= cutoffMs) {
      distinctLikers.add(uStr);
    }
  }

  const distinctCommenters = new Set();
  const comments = Array.isArray(post.comments) ? post.comments : [];

  for (const c of comments) {
    if (!c || !c.authorId || !c.createdAt) continue;
    if (c.flagged === true) continue;

    const commenterStr = c.authorId._id ? c.authorId._id.toString() : c.authorId.toString();
    if (commenterStr === postAuthorStr) continue;
    if (!activeUserIdsSet.has(commenterStr)) continue;

    const commentAtMs = new Date(c.createdAt).getTime();
    const ageHours = (commentAtMs - postCreatedAtMs) / (3600 * 1000);

    if (ageHours < 0) {
      discardedNegativeAges++;
      continue;
    }

    if (commentAtMs <= cutoffMs) {
      distinctCommenters.add(commenterStr);
    }
  }

  const L = distinctLikers.size;
  const C = distinctCommenters.size;
  const score = L + COMMENT_WEIGHT * C;

  return { L, C, score, discardedNegativeAges };
}

// Weekly bar
// Lower median so the bar matches the agreed example
function computeWeeklyBar(scoredPosts) {
  if (!Array.isArray(scoredPosts) || scoredPosts.length === 0) {
    return {
      medianL: 0,
      medianScore: 0,
      minLikers: MIN_LIKERS_FLOOR,
      minScore: 0,
      floorDecidedBar: true,
    };
  }

  const lValues = scoredPosts.map((p) => p.L);
  const scoreValues = scoredPosts.map((p) => p.score);

  const medianL = percentile(lValues, BAR_PERCENTILE);
  const medianScore = percentile(scoreValues, BAR_PERCENTILE);

  const minLikers = Math.max(MIN_LIKERS_FLOOR, medianL);
  const minScore = medianScore;
  const floorDecidedBar = MIN_LIKERS_FLOOR > medianL;

  return {
    medianL,
    medianScore,
    minLikers,
    minScore,
    floorDecidedBar,
  };
}

// Rank candidate posts
function rankAndFilterPosts(scoredPosts, minLikers, minScore, options = {}) {
  const candidateLimit = options.candidateLimit ?? CANDIDATE_POSTS;
  const minEligiblePosts = options.minEligiblePosts ?? MIN_ELIGIBLE_POSTS;

  const totalEligible = scoredPosts.length;
  if (totalEligible < minEligiblePosts) {
    return {
      thinWeek: true,
      postsSectionHidden: true,
      qualifiedAuthors: 0,
      candidates: [],
    };
  }

  const qualifiers = scoredPosts.filter(
    (p) => p.L >= minLikers && p.score >= minScore
  );

  qualifiers.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.L !== a.L) return b.L - a.L;
    const timeA = new Date(a.createdAt).getTime();
    const timeB = new Date(b.createdAt).getTime();
    if (timeB !== timeA) return timeB - timeA;
    const idA = String(a.postId || a._id);
    const idB = String(b.postId || b._id);
    return idA.localeCompare(idB);
  });

  const distinctAuthors = new Set(
    qualifiers.map((p) => (p.authorId ? p.authorId.toString() : "")).filter(Boolean)
  );
  const qualifiedAuthors = distinctAuthors.size;

  // One post per author
  const seenAuthors = new Set();
  const candidates = [];

  for (const post of qualifiers) {
    const authorStr = post.authorId ? post.authorId.toString() : "";
    if (!authorStr || seenAuthors.has(authorStr)) {
      continue;
    }
    seenAuthors.add(authorStr);
    candidates.push(post);
    if (candidates.length >= candidateLimit) {
      break;
    }
  }

  return {
    thinWeek: false,
    postsSectionHidden: false,
    qualifiedAuthors,
    candidates,
  };
}

module.exports = {
  isAllowedCampusRole,
  deriveSnippet,
  checkPostEligibility,
  countValidReactions,
  computeWeeklyBar,
  rankAndFilterPosts,
};
