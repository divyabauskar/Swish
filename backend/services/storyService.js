const cron = require("node-cron");
const { ObjectId } = require("mongodb");
const storyConfig = require("../config/storyConfig");

function toIdVariants(id, ObjectIdCtor = ObjectId) {
  const str = String(id);
  if (ObjectIdCtor && ObjectIdCtor.isValid(str)) {
    return [new ObjectIdCtor(str), str];
  }
  return [str];
}

function isActiveStoryAccount(user) {
  if (!user) return false;
  if (user.emailVerified !== true) return false;
  if (user.accountStatus === "suspended" || user.accountStatus === "pending") return false;
  return true;
}

function formatStoryOwner(user) {
  return {
    _id: String(user._id),
    fullname: user.fullname || user.fullName || "Campus User",
    profilePhoto: user.profilePhoto || "",
    role: user.role || "Student",
    department: user.department || "",
    isPrivate: Boolean(user.isPrivate),
  };
}

function formatStoryItem(
  story,
  {
    viewed = false,
    isOwner = false,
    viewCount = null,
    likeCount = 0,
    likedByMe = false,
    commentCount = 0,
    mentionedMe = false,
    isExpired = false,
    includeArchiveMedia = false,
  } = {}
) {
  const idStr = String(story._id);
  const item = {
    _id: idStr,
    userId: String(story.userId),
    mediaType: story.mediaType,
    mimeType: story.mimeType,
    mediaUrl: story.mediaUrl || `/stories/${idStr}/media`,
    caption: story.caption || "",
    durationSec: story.durationSec ?? null,
    fileSize: story.fileSize || 0,
    createdAt: story.createdAt,
    expiresAt: story.expiresAt,
    viewed: Boolean(viewed),
    likeCount: typeof likeCount === "number" ? likeCount : 0,
    likedByMe: Boolean(likedByMe),
    commentCount: typeof commentCount === "number" ? commentCount : 0,
    mentionedMe: Boolean(mentionedMe),
    resharedFrom: story.resharedFrom || null,
    isExpired: Boolean(isExpired),
  };
  if (isOwner) {
    item.viewCount = typeof viewCount === "number" ? viewCount : 0;
    if (includeArchiveMedia) {
      item.archiveMediaUrl = `/stories/archive/${idStr}/media`;
    }
  }
  return item;
}

async function hasAcceptedFollow({ viewerId, ownerId, followCollec, ObjectIdCtor = ObjectId }) {
  const follow = await followCollec.findOne({
    followerId: { $in: toIdVariants(viewerId, ObjectIdCtor) },
    followingId: { $in: toIdVariants(ownerId, ObjectIdCtor) },
    status: "accepted",
  });
  return Boolean(follow);
}

async function authorizeStoryViewer({
  viewerId,
  owner,
  blockedSet,
  followCollec,
  acceptedFollowIdsSet = null,
  ObjectIdCtor = ObjectId,
}) {
  if (!isActiveStoryAccount(owner)) {
    return { allowed: false, status: 404, message: "Story not found." };
  }
  const ownerIdStr = String(owner._id);
  const viewerIdStr = String(viewerId);
  if (ownerIdStr === viewerIdStr) {
    return { allowed: true, isOwner: true };
  }
  if (blockedSet && blockedSet.has(ownerIdStr)) {
    return { allowed: false, status: 404, message: "Story not found." };
  }
  if (owner.isPrivate) {
    const follows = acceptedFollowIdsSet
      ? acceptedFollowIdsSet.has(ownerIdStr)
      : await hasAcceptedFollow({
          viewerId: viewerIdStr,
          ownerId: ownerIdStr,
          followCollec,
          ObjectIdCtor,
        });
    if (!follows) {
      return {
        allowed: false,
        status: 403,
        message: "Follow this private account to view their stories.",
      };
    }
  }
  return { allowed: true, isOwner: false };
}

/**
 * Remove stories only when explicit archive retention is exceeded (or forced).
 * By default (STORY_ARCHIVE_RETENTION_DAYS === 0), expired stories remain stored for owner archive.
 */
async function cleanupExpiredStories({
  getStoryCollec,
  getStoryViewCollec,
  getStoryLikeCollec,
  getStoryCommentCollec,
  storage,
  now = new Date(),
  retentionDays = storyConfig.STORY_ARCHIVE_RETENTION_DAYS,
  forceDeleteExpired = false,
}) {
  if (!forceDeleteExpired && (!retentionDays || retentionDays <= 0)) {
    return { cleanedCount: 0, deletedFiles: 0, skippedArchiveRetention: true };
  }

  const storyCollec = getStoryCollec();
  const storyViewCollec = getStoryViewCollec();
  const storyLikeCollec = getStoryLikeCollec ? getStoryLikeCollec() : null;
  const storyCommentCollec = getStoryCommentCollec ? getStoryCommentCollec() : null;

  const cutoff = forceDeleteExpired
    ? now
    : new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

  const expired = await storyCollec
    .find({ expiresAt: { $lte: cutoff } }, { projection: { _id: 1, storageKey: 1 } })
    .toArray();

  if (!expired.length) {
    return { cleanedCount: 0, deletedFiles: 0 };
  }

  let deletedFiles = 0;
  const expiredIds = [];
  for (const doc of expired) {
    expiredIds.push(String(doc._id));
    if (doc.storageKey && storage?.deleteMedia) {
      try {
        const removed = await storage.deleteMedia(doc.storageKey);
        if (removed) deletedFiles += 1;
      } catch (err) {
        console.error(`[Stories] Failed to delete expired media ${doc.storageKey}:`, err.message);
      }
    }
  }

  const objectIds = expired.map((doc) => doc._id);
  const cleanupOps = [
    storyViewCollec.deleteMany({ storyId: { $in: expiredIds } }),
    storyCollec.deleteMany({ _id: { $in: objectIds } }),
  ];
  if (storyLikeCollec) {
    cleanupOps.push(storyLikeCollec.deleteMany({ storyId: { $in: expiredIds } }));
  }
  if (storyCommentCollec) {
    cleanupOps.push(storyCommentCollec.deleteMany({ storyId: { $in: expiredIds } }));
  }
  await Promise.all(cleanupOps);

  return { cleanedCount: expired.length, deletedFiles };
}

function startStoryCleanupScheduler({
  getStoryCollec,
  getStoryViewCollec,
  getStoryLikeCollec,
  getStoryCommentCollec,
  storage,
  cronExpression = storyConfig.STORY_CLEANUP_CRON,
}) {
  setImmediate(() => {
    cleanupExpiredStories({
      getStoryCollec,
      getStoryViewCollec,
      getStoryLikeCollec,
      getStoryCommentCollec,
      storage,
    }).catch((err) => {
      console.error("[Stories] Startup expired cleanup failed:", err.message);
    });
  });

  return cron.schedule(cronExpression, () => {
    cleanupExpiredStories({
      getStoryCollec,
      getStoryViewCollec,
      getStoryLikeCollec,
      getStoryCommentCollec,
      storage,
    }).catch((err) => {
      console.error("[Stories] Scheduled expired cleanup failed:", err.message);
    });
  });
}

async function loadStoryEngagementMaps({
  storyIds,
  viewerIdStr,
  blockedSet,
  storyLikeCollec,
  storyCommentCollec,
}) {
  const likeCounts = new Map();
  const likedByMe = new Set();
  const commentCounts = new Map();
  const mentionedMe = new Set();

  if (!Array.isArray(storyIds) || !storyIds.length) {
    return { likeCounts, likedByMe, commentCounts, mentionedMe };
  }

  const [likeDocs, commentDocs] = await Promise.all([
    storyLikeCollec
      ? storyLikeCollec
          .find(
            { storyId: { $in: storyIds } },
            { projection: { storyId: 1, userId: 1 } }
          )
          .toArray()
      : [],
    storyCommentCollec
      ? storyCommentCollec
          .find(
            { storyId: { $in: storyIds } },
            { projection: { storyId: 1, userId: 1, mentions: 1 } }
          )
          .toArray()
      : [],
  ]);

  for (const like of likeDocs) {
    const uid = String(like.userId);
    if (blockedSet && blockedSet.has(uid)) continue;
    const sid = String(like.storyId);
    likeCounts.set(sid, (likeCounts.get(sid) || 0) + 1);
    if (viewerIdStr && uid === viewerIdStr) {
      likedByMe.add(sid);
    }
  }

  for (const comment of commentDocs) {
    const uid = String(comment.userId);
    if (blockedSet && blockedSet.has(uid)) continue;
    const sid = String(comment.storyId);
    commentCounts.set(sid, (commentCounts.get(sid) || 0) + 1);
    if (
      viewerIdStr &&
      Array.isArray(comment.mentions) &&
      comment.mentions.some((m) => String(m.userId) === viewerIdStr)
    ) {
      mentionedMe.add(sid);
    }
  }

  return { likeCounts, likedByMe, commentCounts, mentionedMe };
}

async function buildStoryViewersPayload({
  storyIdStr,
  ownerIdStr,
  blockedSet,
  storyViewCollec,
  storyLikeCollec,
  userCollec,
  ObjectIdCtor = ObjectId,
}) {
  const [rawViews, likeDocs] = await Promise.all([
    storyViewCollec
      .find({ storyId: storyIdStr })
      .sort({ viewedAt: -1 })
      .toArray(),
    storyLikeCollec
      ? storyLikeCollec
          .find({ storyId: storyIdStr }, { projection: { userId: 1 } })
          .toArray()
      : [],
  ]);

  const likedUserIds = new Set(
    likeDocs
      .map((l) => String(l.userId))
      .filter((uid) => uid && !(blockedSet && blockedSet.has(uid)))
  );

  const filteredViews = rawViews.filter((v) => {
    const vId = String(v.viewerId);
    return vId !== ownerIdStr && !(blockedSet && blockedSet.has(vId));
  });

  const viewerIds = [...new Set(filteredViews.map((v) => String(v.viewerId)))];
  const viewerUsers = viewerIds.length
    ? await userCollec
        .find(
          {
            _id: {
              $in: viewerIds.map((id) =>
                ObjectIdCtor.isValid(id) ? new ObjectIdCtor(id) : id
              ),
            },
          },
          {
            projection: {
              fullname: 1,
              fullName: 1,
              profilePhoto: 1,
              role: 1,
              department: 1,
              emailVerified: 1,
              accountStatus: 1,
            },
          }
        )
        .toArray()
    : [];

  const viewerMap = new Map();
  for (const u of viewerUsers) {
    if (isActiveStoryAccount(u)) {
      viewerMap.set(String(u._id), u);
    }
  }

  const viewers = [];
  for (const view of filteredViews) {
    const user = viewerMap.get(String(view.viewerId));
    if (!user) continue;
    const uid = String(user._id);
    viewers.push({
      _id: uid,
      fullname: user.fullname || user.fullName || "Campus User",
      profilePhoto: user.profilePhoto || "",
      role: user.role || "Student",
      department: user.department || "",
      viewedAt: view.viewedAt,
      likedStory: likedUserIds.has(uid),
    });
  }

  return {
    storyId: storyIdStr,
    viewCount: viewers.length,
    likeCount: likedUserIds.size,
    viewers,
  };
}

async function loadStoryCommentsPayload({
  storyIdStr,
  blockedSet,
  storyCommentCollec,
  userCollec,
  ObjectIdCtor = ObjectId,
}) {
  if (!storyCommentCollec) {
    return { storyId: storyIdStr, commentCount: 0, comments: [] };
  }

  const rawComments = await storyCommentCollec
    .find({ storyId: storyIdStr })
    .sort({ createdAt: 1 })
    .toArray();

  const visibleRaw = rawComments.filter(
    (c) => !(blockedSet && blockedSet.has(String(c.userId)))
  );

  const authorIds = [...new Set(visibleRaw.map((c) => String(c.userId)))];
  const authorDocs = authorIds.length
    ? await userCollec
        .find(
          {
            _id: {
              $in: authorIds.map((id) =>
                ObjectIdCtor.isValid(id) ? new ObjectIdCtor(id) : id
              ),
            },
          },
          {
            projection: {
              fullname: 1,
              fullName: 1,
              profilePhoto: 1,
              role: 1,
              department: 1,
              emailVerified: 1,
              accountStatus: 1,
            },
          }
        )
        .toArray()
    : [];

  const authorMap = new Map();
  for (const u of authorDocs) {
    if (isActiveStoryAccount(u)) {
      authorMap.set(String(u._id), u);
    }
  }

  const comments = [];
  for (const doc of visibleRaw) {
    const author = authorMap.get(String(doc.userId));
    if (!author) continue;
    comments.push({
      _id: String(doc._id),
      storyId: String(doc.storyId),
      userId: String(doc.userId),
      text: doc.text,
      mentions: Array.isArray(doc.mentions) ? doc.mentions : [],
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt || null,
      user: {
        _id: String(author._id),
        fullname: author.fullname || author.fullName || "Campus User",
        profilePhoto: author.profilePhoto || "",
        role: author.role || "Student",
      },
    });
  }

  return {
    storyId: storyIdStr,
    commentCount: comments.length,
    comments,
  };
}

module.exports = {
  toIdVariants,
  isActiveStoryAccount,
  formatStoryOwner,
  formatStoryItem,
  hasAcceptedFollow,
  authorizeStoryViewer,
  cleanupExpiredStories,
  startStoryCleanupScheduler,
  loadStoryEngagementMaps,
  buildStoryViewersPayload,
  loadStoryCommentsPayload,
};
