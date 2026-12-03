const express = require("express");
const multer = require("multer");
const { ObjectId } = require("mongodb");
const defaultStoryConfig = require("../config/storyConfig");
const {
  validateUploadedStoryMedia,
  extractIsoBmffDurationSec,
} = require("../services/storyStorage");
const {
  toIdVariants,
  isActiveStoryAccount,
  formatStoryOwner,
  formatStoryItem,
  authorizeStoryViewer,
  loadStoryEngagementMaps,
  buildStoryViewersPayload,
  loadStoryCommentsPayload,
} = require("../services/storyService");

function createUserRateLimiter({ windowMs, max, disabled = false }) {
  const buckets = new Map();
  return (req, res, next) => {
    if (disabled || !max || max <= 0) return next();
    const now = Date.now();
    const key = String(req.user?.id || req.ip || "anon");
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    if (entry.count >= max) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return res.status(429).send("Too many story actions. Please wait a moment and try again.");
    }
    entry.count += 1;
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }
    return next();
  };
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function createStoriesRouter(deps) {
  const {
    auth,
    getUserCollec,
    getFollowCollec,
    getStoryCollec,
    getStoryViewCollec,
    getStoryLikeCollec = null,
    getStoryCommentCollec = null,
    getNotifCollec = null,
    getBlockedEitherWay,
    createNotificationIfNotBlocked = null,
    storage,
    config = defaultStoryConfig,
    nowProvider = () => new Date(),
  } = deps;

  const router = express.Router();
  const maxBytesAllowed = Math.max(
    config.STORY_MAX_IMAGE_BYTES,
    config.STORY_MAX_VIDEO_BYTES
  );
  const allAllowedMimes = new Set([
    ...config.ALLOWED_IMAGE_MIMES,
    ...config.ALLOWED_VIDEO_MIMES,
  ]);
  const maxCommentLength =
    config.STORY_MAX_COMMENT_LENGTH ?? defaultStoryConfig.STORY_MAX_COMMENT_LENGTH;

  const limitStoryLike = createUserRateLimiter({
    windowMs: 60 * 1000,
    max: config.STORY_LIKE_RATE_MAX ?? 60,
    disabled: Boolean(config.DISABLE_RATE_LIMIT),
  });
  const limitStoryComment = createUserRateLimiter({
    windowMs: 60 * 1000,
    max: config.STORY_COMMENT_RATE_MAX ?? 20,
    disabled: Boolean(config.DISABLE_RATE_LIMIT),
  });

  const storyUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytesAllowed, files: 1 },
    fileFilter: (_req, file, callback) => {
      const mime = String(file?.mimetype || "").toLowerCase().trim();
      if (!allAllowedMimes.has(mime)) {
        return callback(
          Object.assign(
            new Error("Only JPEG, PNG, GIF, WebP images and MP4, WebM, MOV videos are allowed."),
            { status: 400 }
          ),
          false
        );
      }
      callback(null, true);
    },
  });

  function isExpired(story, now) {
    return !story?.expiresAt || new Date(story.expiresAt) <= now;
  }

  async function streamMediaFile(story, req, res) {
    let stat;
    try {
      stat = await storage.statMedia(story.storageKey);
    } catch {
      return res.status(404).send("Story media file is unavailable.");
    }

    const fileSize = stat.size;
    const mimeType = story.mimeType || "application/octet-stream";
    res.set("Accept-Ranges", "bytes");
    res.set("Content-Type", mimeType);
    res.set("Cache-Control", "private, max-age=300");

    const range = req.headers.range;
    if (range && typeof range === "string" && range.startsWith("bytes=")) {
      const [startRaw, endRaw] = range.replace(/bytes=/, "").split("-");
      const start = startRaw ? Number.parseInt(startRaw, 10) : 0;
      const end = endRaw ? Number.parseInt(endRaw, 10) : fileSize - 1;

      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        end >= fileSize ||
        start > end
      ) {
        res.set("Content-Range", `bytes */${fileSize}`);
        return res.status(416).end();
      }

      const chunkSize = end - start + 1;
      res.status(206);
      res.set("Content-Range", `bytes ${start}-${end}/${fileSize}`);
      res.set("Content-Length", String(chunkSize));
      return storage.createReadStream(story.storageKey, { start, end }).pipe(res);
    }

    res.set("Content-Length", String(fileSize));
    return storage.createReadStream(story.storageKey).pipe(res);
  }

  async function sendNotificationSafe(notifDoc) {
    if (createNotificationIfNotBlocked) {
      return createNotificationIfNotBlocked(notifDoc);
    }
    if (getNotifCollec) {
      await getNotifCollec().insertOne(notifDoc);
      return true;
    }
    return false;
  }

  /**
   * GET /stories — Active story groups (own active stories, accepted followed accounts, and public accounts).
   */
  router.get("/", auth, async (req, res) => {
    try {
      const now = nowProvider();
      const viewerIdStr = String(req.user.id);
      const userCollec = getUserCollec();
      const followCollec = getFollowCollec();
      const storyCollec = getStoryCollec();
      const storyViewCollec = getStoryViewCollec();
      const storyLikeCollec = getStoryLikeCollec ? getStoryLikeCollec() : null;
      const storyCommentCollec = getStoryCommentCollec ? getStoryCommentCollec() : null;
      const surface = req.query.surface === "campus-life" ? "campus-life" : "stories";
      const activeStoryFilter = surface === "campus-life"
        ? { expiresAt: { $gt: now }, surface: "campus-life" }
        : { expiresAt: { $gt: now }, surface: { $ne: "campus-life" } };

      const [viewerUser, blockedSet, acceptedFollows, activeStories] = await Promise.all([
        userCollec.findOne(
          {
            _id: ObjectId.isValid(viewerIdStr) ? new ObjectId(viewerIdStr) : viewerIdStr,
          },
          {
            projection: {
              fullname: 1,
              fullName: 1,
              profilePhoto: 1,
              role: 1,
              department: 1,
              isPrivate: 1,
            },
          }
        ),
        getBlockedEitherWay(viewerIdStr),
        followCollec
          .find(
            {
              followerId: { $in: toIdVariants(viewerIdStr, ObjectId) },
              status: "accepted",
            },
            { projection: { followingId: 1 } }
          )
          .toArray(),
        storyCollec
          .find(activeStoryFilter)
          .sort({ createdAt: 1 })
          .toArray(),
      ]);

      const acceptedFollowIdsSet = new Set(
        acceptedFollows
          .map((f) => String(f.followingId))
          .filter((id) => id && id !== viewerIdStr && !blockedSet.has(id))
      );

      if (!activeStories.length) {
        return res.json({
          config: defaultStoryConfig.getClientStoryConfig(config),
          currentUser: viewerUser ? formatStoryOwner(viewerUser) : { _id: viewerIdStr },
          ownGroup: null,
          followedGroups: [],
        });
      }

      const activeOwnerIds = [...new Set(activeStories.map((s) => String(s.userId)))];
      const ownerObjectIds = activeOwnerIds.map((id) =>
        ObjectId.isValid(id) ? new ObjectId(id) : id
      );
      const ownerDocs = await userCollec
        .find(
          { _id: { $in: ownerObjectIds } },
          {
            projection: {
              fullname: 1,
              fullName: 1,
              profilePhoto: 1,
              role: 1,
              department: 1,
              isPrivate: 1,
              emailVerified: 1,
              accountStatus: 1,
            },
          }
        )
        .toArray();

      const ownerMap = new Map();
      await Promise.all(
        ownerDocs.map(async (owner) => {
          const access = await authorizeStoryViewer({
            viewerId: viewerIdStr,
            owner,
            blockedSet,
            followCollec,
            acceptedFollowIdsSet,
            ObjectIdCtor: ObjectId,
          });
          if (access.allowed) {
            ownerMap.set(String(owner._id), owner);
          }
        })
      );

      const visibleStories = activeStories.filter((s) => ownerMap.has(String(s.userId)));
      const allVisibleIds = visibleStories.map((s) => String(s._id));
      const followedStoryIds = visibleStories
        .filter((s) => String(s.userId) !== viewerIdStr)
        .map((s) => String(s._id));
      const ownStoryIds = visibleStories
        .filter((s) => String(s.userId) === viewerIdStr)
        .map((s) => String(s._id));

      const [viewerViews, ownViewDocs, engagement] = await Promise.all([
        followedStoryIds.length
          ? storyViewCollec
              .find(
                { viewerId: viewerIdStr, storyId: { $in: followedStoryIds } },
                { projection: { storyId: 1 } }
              )
              .toArray()
          : [],
        ownStoryIds.length
          ? storyViewCollec
              .find(
                { storyId: { $in: ownStoryIds } },
                { projection: { storyId: 1, viewerId: 1 } }
              )
              .toArray()
          : [],
        loadStoryEngagementMaps({
          storyIds: allVisibleIds,
          viewerIdStr,
          blockedSet,
          storyLikeCollec,
          storyCommentCollec,
        }),
      ]);

      const viewedSet = new Set(viewerViews.map((v) => String(v.storyId)));
      const ownViewCounts = new Map();
      for (const view of ownViewDocs) {
        const vId = String(view.viewerId);
        if (vId === viewerIdStr || blockedSet.has(vId)) continue;
        const sId = String(view.storyId);
        ownViewCounts.set(sId, (ownViewCounts.get(sId) || 0) + 1);
      }

      const grouped = new Map();
      for (const story of visibleStories) {
        const sid = String(story._id);
        const ownerId = String(story.userId);
        const isOwner = ownerId === viewerIdStr;
        if (!grouped.has(ownerId)) {
          grouped.set(ownerId, {
            user: formatStoryOwner(ownerMap.get(ownerId)),
            isOwn: isOwner,
            hasUnseen: false,
            unseenCount: 0,
            latestAt: story.createdAt,
            stories: [],
          });
        }
        const entry = grouped.get(ownerId);
        const viewed = isOwner ? false : viewedSet.has(sid);
        if (!isOwner && !viewed) {
          entry.hasUnseen = true;
          entry.unseenCount += 1;
        }
        if (new Date(story.createdAt) > new Date(entry.latestAt)) {
          entry.latestAt = story.createdAt;
        }
        entry.stories.push(
          formatStoryItem(story, {
            viewed,
            isOwner,
            viewCount: isOwner ? ownViewCounts.get(sid) || 0 : null,
            likeCount: engagement.likeCounts.get(sid) || 0,
            likedByMe: engagement.likedByMe.has(sid),
            commentCount: engagement.commentCounts.get(sid) || 0,
            mentionedMe: engagement.mentionedMe.has(sid),
            isExpired: false,
          })
        );
      }

      const ownGroup = grouped.get(viewerIdStr) || null;
      if (ownGroup) {
        ownGroup.hasUnseen = ownGroup.stories.length > 0;
      }

      const followedGroups = [];
      for (const [ownerId, group] of grouped.entries()) {
        if (ownerId === viewerIdStr) continue;
        followedGroups.push(group);
      }

      followedGroups.sort((a, b) => {
        if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
        const aFollowed = acceptedFollowIdsSet.has(String(a.user._id));
        const bFollowed = acceptedFollowIdsSet.has(String(b.user._id));
        if (aFollowed !== bFollowed) return aFollowed ? -1 : 1;
        return new Date(b.latestAt) - new Date(a.latestAt);
      });

      return res.json({
        config: defaultStoryConfig.getClientStoryConfig(config),
        currentUser: viewerUser ? formatStoryOwner(viewerUser) : { _id: viewerIdStr },
        ownGroup,
        followedGroups,
      });
    } catch (err) {
      return res.status(500).send(err.message || "Failed to load stories.");
    }
  });

  /**
   * GET /stories/mentions/search — Eligible campus users for @mention autocomplete.
   * Respects mutual blocks and hides private unfollowed accounts.
   */
  router.get("/mentions/search", auth, async (req, res) => {
    try {
      const q = typeof req.query?.q === "string" ? req.query.q.trim() : "";
      const viewerIdStr = String(req.user.id);
      const userCollec = getUserCollec();
      const followCollec = getFollowCollec();

      const [blockedSet, acceptedFollows] = await Promise.all([
        getBlockedEitherWay(viewerIdStr),
        followCollec
          .find(
            {
              followerId: { $in: toIdVariants(viewerIdStr, ObjectId) },
              status: "accepted",
            },
            { projection: { followingId: 1 } }
          )
          .toArray(),
      ]);

      const followedSet = new Set(acceptedFollows.map((f) => String(f.followingId)));
      const query = {
        emailVerified: true,
        accountStatus: { $nin: ["suspended", "pending"] },
      };
      if (q) {
        query.fullname = { $regex: escapeRegex(q), $options: "i" };
      }

      const cursor = userCollec.find(query, {
        projection: {
          fullname: 1,
          fullName: 1,
          profilePhoto: 1,
          role: 1,
          isPrivate: 1,
          emailVerified: 1,
          accountStatus: 1,
        },
      });
      const candidates =
        typeof cursor.limit === "function"
          ? await cursor.limit(30).toArray()
          : (await cursor.toArray()).slice(0, 30);

      const users = [];
      for (const candidate of candidates) {
        if (!isActiveStoryAccount(candidate)) continue;
        const cid = String(candidate._id);
        if (cid === viewerIdStr || blockedSet.has(cid)) continue;
        if (candidate.isPrivate && !followedSet.has(cid)) continue;
        users.push({
          _id: cid,
          fullname: candidate.fullname || candidate.fullName || "Campus User",
          profilePhoto: candidate.profilePhoto || "",
          role: candidate.role || "Student",
        });
        if (users.length >= 8) break;
      }

      return res.json({ users });
    } catch (err) {
      return res.status(500).send(err.message || "Could not search mentions.");
    }
  });

  /**
   * GET /stories/archive — Private owner-only Stories Archive (active + expired, newest first).
   */
  router.get("/archive", auth, async (req, res) => {
    try {
      const now = nowProvider();
      const ownerIdStr = String(req.user.id);
      const page = Math.max(0, Number.parseInt(String(req.query?.page || "0"), 10) || 0);
      const rawLimit = Number.parseInt(
        String(req.query?.limit || config.STORY_ARCHIVE_PAGE_LIMIT || defaultStoryConfig.STORY_ARCHIVE_PAGE_LIMIT),
        10
      );
      const limit = Math.min(50, Math.max(1, Number.isInteger(rawLimit) ? rawLimit : 24));

      const storyCollec = getStoryCollec();
      const storyViewCollec = getStoryViewCollec();
      const storyLikeCollec = getStoryLikeCollec ? getStoryLikeCollec() : null;
      const storyCommentCollec = getStoryCommentCollec ? getStoryCommentCollec() : null;

      const [blockedSet, ownerDoc] = await Promise.all([
        getBlockedEitherWay(ownerIdStr),
        getUserCollec().findOne(
          { _id: ObjectId.isValid(ownerIdStr) ? new ObjectId(ownerIdStr) : ownerIdStr },
          {
            projection: {
              fullname: 1,
              fullName: 1,
              profilePhoto: 1,
              role: 1,
              department: 1,
              isPrivate: 1,
            },
          }
        ),
      ]);

      const cursor = storyCollec.find({ userId: ownerIdStr }).sort({ createdAt: -1 });
      let pagedStories;
      let totalCount;

      if (typeof storyCollec.countDocuments === "function" && typeof cursor.skip === "function" && typeof cursor.limit === "function") {
        [totalCount, pagedStories] = await Promise.all([
          storyCollec.countDocuments({ userId: ownerIdStr }),
          cursor.skip(page * limit).limit(limit).toArray(),
        ]);
      } else {
        const allOwn = await cursor.toArray();
        totalCount = allOwn.length;
        pagedStories = allOwn.slice(page * limit, (page + 1) * limit);
      }

      const storyIds = pagedStories.map((s) => String(s._id));
      const [viewDocs, engagement] = await Promise.all([
        storyIds.length
          ? storyViewCollec
              .find({ storyId: { $in: storyIds } }, { projection: { storyId: 1, viewerId: 1 } })
              .toArray()
          : [],
        loadStoryEngagementMaps({
          storyIds,
          viewerIdStr: ownerIdStr,
          blockedSet,
          storyLikeCollec,
          storyCommentCollec,
        }),
      ]);

      const viewCounts = new Map();
      for (const v of viewDocs) {
        const vId = String(v.viewerId);
        if (vId === ownerIdStr || blockedSet.has(vId)) continue;
        const sid = String(v.storyId);
        viewCounts.set(sid, (viewCounts.get(sid) || 0) + 1);
      }

      const stories = pagedStories.map((story) => {
        const sid = String(story._id);
        return formatStoryItem(story, {
          viewed: false,
          isOwner: true,
          viewCount: viewCounts.get(sid) || 0,
          likeCount: engagement.likeCounts.get(sid) || 0,
          likedByMe: engagement.likedByMe.has(sid),
          commentCount: engagement.commentCounts.get(sid) || 0,
          isExpired: isExpired(story, now),
          includeArchiveMedia: true,
        });
      });

      return res.json({
        user: ownerDoc ? formatStoryOwner(ownerDoc) : { _id: ownerIdStr },
        stories,
        totalCount,
        page,
        limit,
        hasMore: (page + 1) * limit < totalCount,
      });
    } catch (err) {
      return res.status(500).send(err.message || "Failed to load stories archive.");
    }
  });

  /**
   * GET /stories/archive/:storyId — Fetch single own archived story detail (owner only).
   */
  router.get("/archive/:storyId", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const now = nowProvider();
      const ownerIdStr = String(req.user.id);
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (String(story.userId) !== ownerIdStr) {
        return res.status(403).send("Only the story owner can access their Stories Archive.");
      }

      const sid = String(story._id);
      const storyLikeCollec = getStoryLikeCollec ? getStoryLikeCollec() : null;
      const storyCommentCollec = getStoryCommentCollec ? getStoryCommentCollec() : null;
      const [blockedSet, ownerDoc, viewDocs, engagement] = await Promise.all([
        getBlockedEitherWay(ownerIdStr),
        getUserCollec().findOne(
          { _id: ObjectId.isValid(ownerIdStr) ? new ObjectId(ownerIdStr) : ownerIdStr },
          {
            projection: {
              fullname: 1,
              fullName: 1,
              profilePhoto: 1,
              role: 1,
              department: 1,
              isPrivate: 1,
            },
          }
        ),
        getStoryViewCollec()
          .find({ storyId: sid }, { projection: { viewerId: 1 } })
          .toArray(),
        loadStoryEngagementMaps({
          storyIds: [sid],
          viewerIdStr: ownerIdStr,
          blockedSet: new Set(),
          storyLikeCollec,
          storyCommentCollec,
        }),
      ]);

      const viewCount = viewDocs.filter((v) => {
        const vid = String(v.viewerId);
        return vid !== ownerIdStr && !blockedSet.has(vid);
      }).length;

      return res.json({
        user: ownerDoc ? formatStoryOwner(ownerDoc) : { _id: ownerIdStr },
        story: formatStoryItem(story, {
          viewed: false,
          isOwner: true,
          viewCount,
          likeCount: engagement.likeCounts.get(sid) || 0,
          likedByMe: engagement.likedByMe.has(sid),
          commentCount: engagement.commentCounts.get(sid) || 0,
          isExpired: isExpired(story, now),
          includeArchiveMedia: true,
        }),
      });
    } catch (err) {
      return res.status(500).send(err.message || "Failed to load archived story.");
    }
  });

  /**
   * GET /stories/archive/:storyId/media — Stream owner's archived story media (owner only).
   */
  router.get("/archive/:storyId/media", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (String(story.userId) !== String(req.user.id)) {
        return res.status(403).send("Only the story owner can access archived story media.");
      }

      return streamMediaFile(story, req, res);
    } catch (err) {
      return res.status(500).send(err.message || "Could not load archived story media.");
    }
  });

  /**
   * GET /stories/archive/:storyId/views — Owner-only archive viewer list with like badges.
   */
  router.get("/archive/:storyId/views", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const ownerIdStr = String(req.user.id);
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (String(story.userId) !== ownerIdStr) {
        return res.status(403).send("Only the story owner can inspect archived story viewers.");
      }

      const blockedSet = await getBlockedEitherWay(ownerIdStr);
      const payload = await buildStoryViewersPayload({
        storyIdStr: String(story._id),
        ownerIdStr,
        blockedSet,
        storyViewCollec: getStoryViewCollec(),
        storyLikeCollec: getStoryLikeCollec ? getStoryLikeCollec() : null,
        userCollec: getUserCollec(),
        ObjectIdCtor: ObjectId,
      });

      return res.json(payload);
    } catch (err) {
      return res.status(500).send(err.message || "Could not load archived story viewers.");
    }
  });

  /**
   * GET /stories/archive/:storyId/comments — Owner-only archive comment history.
   */
  router.get("/archive/:storyId/comments", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const ownerIdStr = String(req.user.id);
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (String(story.userId) !== ownerIdStr) {
        return res.status(403).send("Only the story owner can access archived story comments.");
      }

      const blockedSet = await getBlockedEitherWay(ownerIdStr);
      const payload = await loadStoryCommentsPayload({
        storyIdStr: String(story._id),
        blockedSet,
        storyCommentCollec: getStoryCommentCollec ? getStoryCommentCollec() : null,
        userCollec: getUserCollec(),
        ObjectIdCtor: ObjectId,
      });

      return res.json(payload);
    } catch (err) {
      return res.status(500).send(err.message || "Could not load archived story comments.");
    }
  });

  /**
   * POST /stories — Upload and create a 24-hour story (image or short video).
   */
  router.post("/", auth, storyUpload.single("media"), async (req, res) => {
    let savedStorageKey = null;
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).send("Please select an image or video for your story.");
      }

      const validation = validateUploadedStoryMedia(req.file.buffer, req.file.mimetype);
      if (!validation.valid) {
        return res.status(400).send(validation.error);
      }

      const maxBytesForType =
        validation.mediaType === "image"
          ? config.STORY_MAX_IMAGE_BYTES
          : config.STORY_MAX_VIDEO_BYTES;
      if (req.file.buffer.length > maxBytesForType) {
        const limitMb = Math.round((maxBytesForType / (1024 * 1024)) * 10) / 10;
        return res
          .status(413)
          .send(
            `${validation.mediaType === "image" ? "Image" : "Video"} exceeds the ${limitMb} MB story limit.`
          );
      }

      const rawCaption = req.body?.caption;
      if (rawCaption !== undefined && typeof rawCaption !== "string") {
        return res.status(400).send("Story caption must be text.");
      }
      const caption = typeof rawCaption === "string" ? rawCaption.trim() : "";
      if (caption.length > config.STORY_MAX_CAPTION_LENGTH) {
        return res
          .status(400)
          .send(`Story caption must be ${config.STORY_MAX_CAPTION_LENGTH} characters or fewer.`);
      }

      let durationSec = null;
      if (validation.mediaType === "video") {
        const parsedBinaryDuration = extractIsoBmffDurationSec(req.file.buffer);
        const rawClientDuration = req.body?.durationSec;
        let clientDuration = null;
        if (rawClientDuration !== undefined && rawClientDuration !== "") {
          clientDuration = Number(rawClientDuration);
          if (!Number.isFinite(clientDuration) || clientDuration <= 0) {
            return res.status(400).send("Invalid video duration.");
          }
        }
        durationSec = parsedBinaryDuration ?? clientDuration;
        if (durationSec !== null && durationSec > config.STORY_MAX_VIDEO_DURATION_SEC) {
          return res
            .status(400)
            .send(`Story videos cannot exceed ${config.STORY_MAX_VIDEO_DURATION_SEC} seconds.`);
        }
      }

      const storyObjectId = new ObjectId();
      const storyIdStr = storyObjectId.toString();
      const saved = await storage.saveMedia(storyIdStr, validation.mimeType, req.file.buffer);
      savedStorageKey = saved.storageKey;

      const createdAt = nowProvider();
      const expiresAt = new Date(createdAt.getTime() + config.STORY_TTL_MS);

      const storyDoc = {
        _id: storyObjectId,
        userId: String(req.user.id),
        mediaType: validation.mediaType,
        mimeType: validation.mimeType,
        mediaUrl: `/stories/${storyIdStr}/media`,
        storageKey: saved.storageKey,
        fileSize: saved.fileSize,
        durationSec,
        caption,
        surface: req.body?.surface === "campus-life" ? "campus-life" : "stories",
        createdAt,
        expiresAt,
      };

      await getStoryCollec().insertOne(storyDoc);
      return res.status(201).json({
        story: formatStoryItem(storyDoc, {
          viewed: false,
          isOwner: true,
          viewCount: 0,
          likeCount: 0,
          likedByMe: false,
          commentCount: 0,
          isExpired: false,
        }),
      });
    } catch (err) {
      if (savedStorageKey) {
        try {
          await storage.deleteMedia(savedStorageKey);
        } catch {
          // Best-effort orphan cleanup
        }
      }
      return res.status(500).send(err.message || "Could not publish story.");
    }
  });

  /**
   * GET /stories/user/:userId — Fetch active non-expired stories for a user.
   */
  router.get("/user/:userId", auth, async (req, res) => {
    try {
      const targetUserId = String(req.params.userId);
      if (!ObjectId.isValid(targetUserId)) {
        return res.status(400).send("Invalid user ID.");
      }

      const now = nowProvider();
      const viewerIdStr = String(req.user.id);
      const userCollec = getUserCollec();
      const followCollec = getFollowCollec();
      const storyCollec = getStoryCollec();
      const storyViewCollec = getStoryViewCollec();
      const storyLikeCollec = getStoryLikeCollec ? getStoryLikeCollec() : null;
      const storyCommentCollec = getStoryCommentCollec ? getStoryCommentCollec() : null;

      const [owner, blockedSet] = await Promise.all([
        userCollec.findOne(
          { _id: new ObjectId(targetUserId) },
          {
            projection: {
              fullname: 1,
              fullName: 1,
              profilePhoto: 1,
              role: 1,
              department: 1,
              isPrivate: 1,
              emailVerified: 1,
              accountStatus: 1,
            },
          }
        ),
        getBlockedEitherWay(viewerIdStr),
      ]);

      const access = await authorizeStoryViewer({
        viewerId: viewerIdStr,
        owner,
        blockedSet,
        followCollec,
        ObjectIdCtor: ObjectId,
      });
      if (!access.allowed) {
        return res.status(access.status).send(access.message);
      }

      const stories = await storyCollec
        .find({ userId: targetUserId, expiresAt: { $gt: now } })
        .sort({ createdAt: 1 })
        .toArray();

      const storyIds = stories.map((s) => String(s._id));
      let viewedSet = new Set();
      const ownerViewCounts = new Map();

      const [, engagement] = await Promise.all([
        (async () => {
          if (!storyIds.length) return;
          if (access.isOwner) {
            const allViews = await storyViewCollec
              .find(
                { storyId: { $in: storyIds } },
                { projection: { storyId: 1, viewerId: 1 } }
              )
              .toArray();
            for (const v of allViews) {
              const vId = String(v.viewerId);
              if (vId === viewerIdStr || blockedSet.has(vId)) continue;
              const sId = String(v.storyId);
              ownerViewCounts.set(sId, (ownerViewCounts.get(sId) || 0) + 1);
            }
          } else {
            const myViews = await storyViewCollec
              .find(
                { viewerId: viewerIdStr, storyId: { $in: storyIds } },
                { projection: { storyId: 1 } }
              )
              .toArray();
            viewedSet = new Set(myViews.map((v) => String(v.storyId)));
          }
        })(),
        loadStoryEngagementMaps({
          storyIds,
          viewerIdStr,
          blockedSet,
          storyLikeCollec,
          storyCommentCollec,
        }),
      ]);

      const formatted = stories.map((story) => {
        const sid = String(story._id);
        return formatStoryItem(story, {
          viewed: access.isOwner ? false : viewedSet.has(sid),
          isOwner: access.isOwner,
          viewCount: access.isOwner ? ownerViewCounts.get(sid) || 0 : null,
          likeCount: engagement.likeCounts.get(sid) || 0,
          likedByMe: engagement.likedByMe.has(sid),
          commentCount: engagement.commentCounts.get(sid) || 0,
          mentionedMe: engagement.mentionedMe.has(sid),
          isExpired: false,
        });
      });

      return res.json({
        user: formatStoryOwner(owner),
        isOwn: access.isOwner,
        hasUnseen: access.isOwner
          ? formatted.length > 0
          : formatted.some((s) => !s.viewed),
        stories: formatted,
      });
    } catch (err) {
      return res.status(500).send(err.message || "Failed to load user stories.");
    }
  });

  /**
   * GET /stories/:storyId — Fetch single active story metadata (e.g., from notifications).
   */
  router.get("/:storyId", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const now = nowProvider();
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }

      const viewerIdStr = String(req.user.id);
      const isOwner = String(story.userId) === viewerIdStr;

      if (isExpired(story, now)) {
        return res.status(410).json({
          message: "This story has expired.",
          expired: true,
          isOwner,
          storyId: String(story._id),
        });
      }

      const [owner, blockedSet] = await Promise.all([
        getUserCollec().findOne(
          {
            _id: ObjectId.isValid(String(story.userId))
              ? new ObjectId(String(story.userId))
              : String(story.userId),
          },
          {
            projection: {
              fullname: 1,
              fullName: 1,
              profilePhoto: 1,
              role: 1,
              department: 1,
              isPrivate: 1,
              emailVerified: 1,
              accountStatus: 1,
            },
          }
        ),
        getBlockedEitherWay(viewerIdStr),
      ]);

      const access = await authorizeStoryViewer({
        viewerId: viewerIdStr,
        owner,
        blockedSet,
        followCollec: getFollowCollec(),
        ObjectIdCtor: ObjectId,
      });
      if (!access.allowed) {
        return res.status(access.status).send(access.message);
      }

      const sid = String(story._id);
      const [engagement, myView, ownerViews] = await Promise.all([
        loadStoryEngagementMaps({
          storyIds: [sid],
          viewerIdStr,
          blockedSet,
          storyLikeCollec: getStoryLikeCollec ? getStoryLikeCollec() : null,
          storyCommentCollec: getStoryCommentCollec ? getStoryCommentCollec() : null,
        }),
        access.isOwner
          ? null
          : getStoryViewCollec().findOne({ storyId: sid, viewerId: viewerIdStr }),
        access.isOwner
          ? getStoryViewCollec().find({ storyId: sid }, { projection: { viewerId: 1 } }).toArray()
          : [],
      ]);

      const viewCount = access.isOwner
        ? ownerViews.filter((v) => String(v.viewerId) !== viewerIdStr && !blockedSet.has(String(v.viewerId))).length
        : null;

      return res.json({
        user: formatStoryOwner(owner),
        isOwn: access.isOwner,
        story: formatStoryItem(story, {
          viewed: access.isOwner ? false : Boolean(myView),
          isOwner: access.isOwner,
          viewCount,
          likeCount: engagement.likeCounts.get(sid) || 0,
          likedByMe: engagement.likedByMe.has(sid),
          commentCount: engagement.commentCounts.get(sid) || 0,
          mentionedMe: engagement.mentionedMe.has(sid),
          isExpired: false,
        }),
      });
    } catch (err) {
      return res.status(500).send(err.message || "Could not load story.");
    }
  });

  /**
   * GET /stories/:storyId/media — Stream authorized, non-expired media with HTTP Range support.
   */
  router.get("/:storyId/media", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const now = nowProvider();
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (isExpired(story, now)) {
        return res.status(410).send("This story has expired.");
      }

      const viewerIdStr = String(req.user.id);
      const [owner, blockedSet] = await Promise.all([
        getUserCollec().findOne(
          {
            _id: ObjectId.isValid(String(story.userId))
              ? new ObjectId(String(story.userId))
              : String(story.userId),
          },
          { projection: { isPrivate: 1, emailVerified: 1, accountStatus: 1 } }
        ),
        getBlockedEitherWay(viewerIdStr),
      ]);

      const access = await authorizeStoryViewer({
        viewerId: viewerIdStr,
        owner,
        blockedSet,
        followCollec: getFollowCollec(),
        ObjectIdCtor: ObjectId,
      });
      if (!access.allowed) {
        return res.status(access.status).send(access.message);
      }

      return streamMediaFile(story, req, res);
    } catch (err) {
      return res.status(500).send(err.message || "Could not load story media.");
    }
  });

  /**
   * POST /stories/:storyId/view — Record a unique story view idempotently.
   */
  router.post("/:storyId/view", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const now = nowProvider();
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (isExpired(story, now)) {
        return res.status(410).send("This story has expired.");
      }

      const viewerIdStr = String(req.user.id);
      const [owner, blockedSet] = await Promise.all([
        getUserCollec().findOne(
          {
            _id: ObjectId.isValid(String(story.userId))
              ? new ObjectId(String(story.userId))
              : String(story.userId),
          },
          { projection: { isPrivate: 1, emailVerified: 1, accountStatus: 1 } }
        ),
        getBlockedEitherWay(viewerIdStr),
      ]);

      const access = await authorizeStoryViewer({
        viewerId: viewerIdStr,
        owner,
        blockedSet,
        followCollec: getFollowCollec(),
        ObjectIdCtor: ObjectId,
      });
      if (!access.allowed) {
        return res.status(access.status).send(access.message);
      }

      if (access.isOwner) {
        return res.json({ ok: true, isOwner: true, viewed: true });
      }

      await getStoryViewCollec().updateOne(
        { storyId: String(story._id), viewerId: viewerIdStr },
        {
          $setOnInsert: {
            storyId: String(story._id),
            viewerId: viewerIdStr,
            viewedAt: now,
          },
        },
        { upsert: true }
      );

      return res.json({ ok: true, isOwner: false, viewed: true });
    } catch (err) {
      return res.status(500).send(err.message || "Could not record story view.");
    }
  });

  /**
   * GET /stories/:storyId/views — Owner-only view count & viewer list (with likedStory status).
   */
  router.get("/:storyId/views", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const now = nowProvider();
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (String(story.userId) !== String(req.user.id)) {
        return res.status(403).send("Only the story owner can see who viewed this story.");
      }
      if (isExpired(story, now)) {
        return res.status(410).send("This story has expired.");
      }

      const ownerIdStr = String(req.user.id);
      const blockedSet = await getBlockedEitherWay(ownerIdStr);
      const payload = await buildStoryViewersPayload({
        storyIdStr: String(story._id),
        ownerIdStr,
        blockedSet,
        storyViewCollec: getStoryViewCollec(),
        storyLikeCollec: getStoryLikeCollec ? getStoryLikeCollec() : null,
        userCollec: getUserCollec(),
        ObjectIdCtor: ObjectId,
      });

      return res.json(payload);
    } catch (err) {
      return res.status(500).send(err.message || "Could not load story viewers.");
    }
  });

  /**
   * POST /stories/:storyId/like — Like an active story idempotently and notify owner once.
   */
  router.post("/:storyId/like", auth, limitStoryLike, async (req, res) => {
    try {
      if (!getStoryLikeCollec) {
        return res.status(501).send("Story likes are unavailable.");
      }
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const now = nowProvider();
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (isExpired(story, now)) {
        return res.status(410).send("Cannot like an expired story.");
      }

      const viewerIdStr = String(req.user.id);
      const storyOwnerStr = String(story.userId);
      const [owner, actorUser, blockedSet] = await Promise.all([
        getUserCollec().findOne(
          {
            _id: ObjectId.isValid(storyOwnerStr) ? new ObjectId(storyOwnerStr) : storyOwnerStr,
          },
          { projection: { isPrivate: 1, emailVerified: 1, accountStatus: 1 } }
        ),
        getUserCollec().findOne(
          {
            _id: ObjectId.isValid(viewerIdStr) ? new ObjectId(viewerIdStr) : viewerIdStr,
          },
          { projection: { fullname: 1, fullName: 1, profilePhoto: 1 } }
        ),
        getBlockedEitherWay(viewerIdStr),
      ]);

      const access = await authorizeStoryViewer({
        viewerId: viewerIdStr,
        owner,
        blockedSet,
        followCollec: getFollowCollec(),
        ObjectIdCtor: ObjectId,
      });
      if (!access.allowed) {
        return res.status(access.status).send(access.message);
      }

      const sid = String(story._id);
      const storyLikeCollec = getStoryLikeCollec();
      const upsertRes = await storyLikeCollec.updateOne(
        { storyId: sid, userId: viewerIdStr },
        {
          $setOnInsert: {
            storyId: sid,
            userId: viewerIdStr,
            createdAt: now,
          },
        },
        { upsert: true }
      );

      if (upsertRes.upsertedCount > 0 && storyOwnerStr !== viewerIdStr) {
        const ownerObjId = ObjectId.isValid(storyOwnerStr)
          ? new ObjectId(storyOwnerStr)
          : storyOwnerStr;
        const viewerObjId = ObjectId.isValid(viewerIdStr)
          ? new ObjectId(viewerIdStr)
          : viewerIdStr;

        const existingNotif = getNotifCollec
          ? await getNotifCollec().findOne({
              recipientId: ownerObjId,
              senderId: viewerObjId,
              type: "story_like",
              storyId: sid,
            })
          : null;

        if (!existingNotif) {
          await sendNotificationSafe({
            recipientId: ownerObjId,
            senderId: viewerObjId,
            senderName: actorUser?.fullname || actorUser?.fullName || "Campus User",
            senderPhoto: actorUser?.profilePhoto || "",
            type: "story_like",
            storyId: sid,
            status: "unread",
            createdAt: now,
          });
        }
      }

      const allLikes = await storyLikeCollec
        .find({ storyId: sid }, { projection: { userId: 1 } })
        .toArray();
      const likeCount = allLikes.filter((l) => !blockedSet.has(String(l.userId))).length;

      return res.json({ liked: true, likeCount });
    } catch (err) {
      return res.status(500).send(err.message || "Could not like story.");
    }
  });

  /**
   * DELETE /stories/:storyId/like — Unlike an active story without sending notifications.
   */
  router.delete("/:storyId/like", auth, limitStoryLike, async (req, res) => {
    try {
      if (!getStoryLikeCollec) {
        return res.status(501).send("Story likes are unavailable.");
      }
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const now = nowProvider();
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (isExpired(story, now)) {
        return res.status(410).send("Cannot unlike an expired story.");
      }

      const viewerIdStr = String(req.user.id);
      const [owner, blockedSet] = await Promise.all([
        getUserCollec().findOne(
          {
            _id: ObjectId.isValid(String(story.userId))
              ? new ObjectId(String(story.userId))
              : String(story.userId),
          },
          { projection: { isPrivate: 1, emailVerified: 1, accountStatus: 1 } }
        ),
        getBlockedEitherWay(viewerIdStr),
      ]);

      const access = await authorizeStoryViewer({
        viewerId: viewerIdStr,
        owner,
        blockedSet,
        followCollec: getFollowCollec(),
        ObjectIdCtor: ObjectId,
      });
      if (!access.allowed) {
        return res.status(access.status).send(access.message);
      }

      const sid = String(story._id);
      const storyLikeCollec = getStoryLikeCollec();
      await storyLikeCollec.deleteOne({ storyId: sid, userId: viewerIdStr });

      const allLikes = await storyLikeCollec
        .find({ storyId: sid }, { projection: { userId: 1 } })
        .toArray();
      const likeCount = allLikes.filter((l) => !blockedSet.has(String(l.userId))).length;

      return res.json({ liked: false, likeCount });
    } catch (err) {
      return res.status(500).send(err.message || "Could not unlike story.");
    }
  });

  /**
   * GET /stories/:storyId/comments — Public comments for an authorized active story viewer.
   */
  router.get("/:storyId/comments", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const now = nowProvider();
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (isExpired(story, now)) {
        return res.status(410).send("This story has expired.");
      }

      const viewerIdStr = String(req.user.id);
      const [owner, blockedSet] = await Promise.all([
        getUserCollec().findOne(
          {
            _id: ObjectId.isValid(String(story.userId))
              ? new ObjectId(String(story.userId))
              : String(story.userId),
          },
          { projection: { isPrivate: 1, emailVerified: 1, accountStatus: 1 } }
        ),
        getBlockedEitherWay(viewerIdStr),
      ]);

      const access = await authorizeStoryViewer({
        viewerId: viewerIdStr,
        owner,
        blockedSet,
        followCollec: getFollowCollec(),
        ObjectIdCtor: ObjectId,
      });
      if (!access.allowed) {
        return res.status(access.status).send(access.message);
      }

      const payload = await loadStoryCommentsPayload({
        storyIdStr: String(story._id),
        blockedSet,
        storyCommentCollec: getStoryCommentCollec ? getStoryCommentCollec() : null,
        userCollec: getUserCollec(),
        ObjectIdCtor: ObjectId,
      });

      return res.json(payload);
    } catch (err) {
      return res.status(500).send(err.message || "Could not load story comments.");
    }
  });

  /**
   * POST /stories/:storyId/comments — Add a public comment (with optional @mentions) on an active story.
   */
  router.post("/:storyId/comments", auth, limitStoryComment, async (req, res) => {
    try {
      if (!getStoryCommentCollec) {
        return res.status(501).send("Story comments are unavailable.");
      }
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const rawText = req.body?.text;
      if (typeof rawText !== "string") {
        return res.status(400).send("Comment text is required.");
      }
      const text = rawText.trim();
      if (!text) {
        return res.status(400).send("Comment cannot be empty.");
      }
      if (text.length > maxCommentLength) {
        return res
          .status(400)
          .send(`Comments must be ${maxCommentLength} characters or fewer.`);
      }

      const rawClientReqId =
        typeof req.body?.clientRequestId === "string" ? req.body.clientRequestId.trim() : "";
      const clientRequestId = rawClientReqId ? rawClientReqId.slice(0, 80) : null;

      const now = nowProvider();
      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }
      if (isExpired(story, now)) {
        return res.status(410).send("Cannot comment on an expired story.");
      }

      const viewerIdStr = String(req.user.id);
      const storyOwnerStr = String(story.userId);
      const userCollec = getUserCollec();
      const followCollec = getFollowCollec();

      const [owner, actorUser, blockedSet] = await Promise.all([
        userCollec.findOne(
          {
            _id: ObjectId.isValid(storyOwnerStr) ? new ObjectId(storyOwnerStr) : storyOwnerStr,
          },
          { projection: { _id: 1, isPrivate: 1, emailVerified: 1, accountStatus: 1 } }
        ),
        userCollec.findOne(
          {
            _id: ObjectId.isValid(viewerIdStr) ? new ObjectId(viewerIdStr) : viewerIdStr,
          },
          { projection: { fullname: 1, fullName: 1, profilePhoto: 1, role: 1 } }
        ),
        getBlockedEitherWay(viewerIdStr),
      ]);

      const access = await authorizeStoryViewer({
        viewerId: viewerIdStr,
        owner,
        blockedSet,
        followCollec,
        ObjectIdCtor: ObjectId,
      });
      if (!access.allowed) {
        return res.status(access.status).send(access.message);
      }

      const sid = String(story._id);
      const storyCommentCollec = getStoryCommentCollec();

      const existingComments = await storyCommentCollec
        .find({ storyId: sid })
        .sort({ createdAt: 1 })
        .toArray();

      // Prevent duplicate submissions (explicit clientRequestId or rapid identical text within 5s)
      const duplicate = existingComments.find((c) => {
        if (String(c.userId) !== viewerIdStr) return false;
        if (clientRequestId && c.clientRequestId === clientRequestId) return true;
        return (
          c.text === text &&
          Math.abs(now.getTime() - new Date(c.createdAt).getTime()) <= 5000
        );
      });

      const formatAuthorSnippet = () => ({
        _id: viewerIdStr,
        fullname: actorUser?.fullname || actorUser?.fullName || "Campus User",
        profilePhoto: actorUser?.profilePhoto || "",
        role: actorUser?.role || "Student",
      });

      if (duplicate) {
        const visibleCount = existingComments.filter(
          (c) => !blockedSet.has(String(c.userId))
        ).length;
        return res.status(200).json({
          deduplicated: true,
          commentCount: visibleCount,
          comment: {
            _id: String(duplicate._id),
            storyId: sid,
            userId: viewerIdStr,
            text: duplicate.text,
            mentions: Array.isArray(duplicate.mentions) ? duplicate.mentions : [],
            createdAt: duplicate.createdAt,
            updatedAt: duplicate.updatedAt || null,
            user: formatAuthorSnippet(),
          },
        });
      }

      // Resolve validated mentions safely (supports explicit mentionIds and inline @Name tokens)
      const rawMentionIds = Array.isArray(req.body?.mentionIds) ? req.body.mentionIds : [];
      const uniqueMentionIds = [
        ...new Set(
          rawMentionIds
            .map(String)
            .filter((id) => ObjectId.isValid(id) && id !== viewerIdStr && !blockedSet.has(id))
        ),
      ].slice(0, 5);

      const resolvedMentions = [];
      const seenMentionIds = new Set();

      const addMentionIfEligible = async (mu) => {
        if (!mu || !isActiveStoryAccount(mu)) return;
        const mId = String(mu._id);
        if (mId === viewerIdStr || blockedSet.has(mId) || seenMentionIds.has(mId)) return;
        if (mu.isPrivate && mId !== storyOwnerStr) {
          const viewerFollowsMentioned = await followCollec.findOne({
            followerId: { $in: toIdVariants(viewerIdStr, ObjectId) },
            followingId: { $in: toIdVariants(mId, ObjectId) },
            status: "accepted",
          });
          if (!viewerFollowsMentioned) return;
        }
        seenMentionIds.add(mId);
        resolvedMentions.push({
          userId: mId,
          fullname: mu.fullname || mu.fullName || "Campus User",
          role: mu.role || "Student",
        });
      };

      if (uniqueMentionIds.length) {
        const mentionUsers = await userCollec
          .find(
            { _id: { $in: uniqueMentionIds.map((id) => new ObjectId(id)) } },
            {
              projection: {
                fullname: 1,
                fullName: 1,
                role: 1,
                isPrivate: 1,
                emailVerified: 1,
                accountStatus: 1,
              },
            }
          )
          .toArray();

        for (const mu of mentionUsers) {
          await addMentionIfEligible(mu);
        }
      }

      if (text.includes("@") && resolvedMentions.length < 5) {
        const activeCandidates = await userCollec
          .find(
            {
              emailVerified: true,
              accountStatus: { $nin: ["suspended", "pending"] },
            },
            {
              projection: {
                fullname: 1,
                fullName: 1,
                role: 1,
                isPrivate: 1,
                emailVerified: 1,
                accountStatus: 1,
              },
            }
          )
          .toArray();

        const lowerText = text.toLowerCase();
        for (const cand of activeCandidates) {
          if (resolvedMentions.length >= 5) break;
          const full = (cand.fullname || cand.fullName || "").trim();
          if (!full) continue;
          const escapedName = escapeRegex(full.toLowerCase());
          const tokenRegex = new RegExp(`(?:^|\\s)@${escapedName}(?:$|[^a-z0-9_])`);
          if (tokenRegex.test(lowerText)) {
            await addMentionIfEligible(cand);
          }
        }
      }

      const commentObjId = new ObjectId();
      const commentIdStr = commentObjId.toString();
      const commentDoc = {
        _id: commentObjId,
        storyId: sid,
        userId: viewerIdStr,
        text,
        mentions: resolvedMentions,
        ...(clientRequestId ? { clientRequestId } : {}),
        createdAt: now,
        updatedAt: null,
      };

      try {
        await storyCommentCollec.insertOne(commentDoc);
      } catch (insertErr) {
        if (insertErr?.code === 11000 && clientRequestId) {
          const raced = await storyCommentCollec.findOne({
            storyId: sid,
            userId: viewerIdStr,
            clientRequestId,
          });
          if (raced) {
            return res.status(200).json({
              deduplicated: true,
              commentCount: existingComments.filter((c) => !blockedSet.has(String(c.userId))).length,
              comment: {
                _id: String(raced._id),
                storyId: sid,
                userId: viewerIdStr,
                text: raced.text,
                mentions: Array.isArray(raced.mentions) ? raced.mentions : [],
                createdAt: raced.createdAt,
                updatedAt: raced.updatedAt || null,
                user: formatAuthorSnippet(),
              },
            });
          }
        }
        throw insertErr;
      }

      const senderObjId = ObjectId.isValid(viewerIdStr) ? new ObjectId(viewerIdStr) : viewerIdStr;
      const senderName = actorUser?.fullname || actorUser?.fullName || "Campus User";
      const senderPhoto = actorUser?.profilePhoto || "";
      const commentPreview = text.slice(0, 120);

      // Owner comment notification (never self-notify)
      if (storyOwnerStr !== viewerIdStr) {
        const ownerObjId = ObjectId.isValid(storyOwnerStr)
          ? new ObjectId(storyOwnerStr)
          : storyOwnerStr;
        await sendNotificationSafe({
          recipientId: ownerObjId,
          senderId: senderObjId,
          senderName,
          senderPhoto,
          type: "story_comment",
          storyId: sid,
          commentId: commentIdStr,
          commentText: commentPreview,
          status: "unread",
          createdAt: now,
        });
      }

      // Mention notifications (only if mentioned user is authorized to view this story)
      for (const mention of resolvedMentions) {
        if (mention.userId === viewerIdStr || mention.userId === storyOwnerStr) continue;
        const mentionBlockedSet = await getBlockedEitherWay(mention.userId);
        const mentionCanSeeStory = await authorizeStoryViewer({
          viewerId: mention.userId,
          owner,
          blockedSet: mentionBlockedSet,
          followCollec,
          ObjectIdCtor: ObjectId,
        });
        if (!mentionCanSeeStory.allowed) continue;

        const mentionObjId = ObjectId.isValid(mention.userId)
          ? new ObjectId(mention.userId)
          : mention.userId;
        await sendNotificationSafe({
          recipientId: mentionObjId,
          senderId: senderObjId,
          senderName,
          senderPhoto,
          type: "story_mention",
          storyId: sid,
          commentId: commentIdStr,
          commentText: commentPreview,
          status: "unread",
          createdAt: now,
        });
      }

      const visibleCount =
        existingComments.filter((c) => !blockedSet.has(String(c.userId))).length + 1;

      return res.status(201).json({
        commentCount: visibleCount,
        comment: {
          _id: commentIdStr,
          storyId: sid,
          userId: viewerIdStr,
          text,
          mentions: resolvedMentions,
          createdAt: now,
          updatedAt: null,
          user: formatAuthorSnippet(),
        },
      });
    } catch (err) {
      return res.status(500).send(err.message || "Could not post story comment.");
    }
  });

  /**
   * DELETE /stories/:storyId/comments/:commentId — Delete comment (comment author, story owner, or Admin).
   */
  router.delete("/:storyId/comments/:commentId", auth, async (req, res) => {
    try {
      if (!getStoryCommentCollec) {
        return res.status(501).send("Story comments are unavailable.");
      }
      const { storyId, commentId } = req.params;
      if (!ObjectId.isValid(storyId) || !ObjectId.isValid(commentId)) {
        return res.status(400).send("Invalid story or comment ID.");
      }

      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }

      const sid = String(story._id);
      const storyCommentCollec = getStoryCommentCollec();
      const comment = await storyCommentCollec.findOne({
        _id: new ObjectId(commentId),
        storyId: sid,
      });
      if (!comment) {
        return res.status(404).send("Comment not found.");
      }

      const actorIdStr = String(req.user.id);
      const isCommentAuthor = String(comment.userId) === actorIdStr;
      const isStoryOwner = String(story.userId) === actorIdStr;
      const isAdmin = req.user.role === "Admin";

      if (!isCommentAuthor && !isStoryOwner && !isAdmin) {
        return res.status(403).send("You do not have permission to delete this comment.");
      }

      await storyCommentCollec.deleteOne({ _id: comment._id });
      const blockedSet = await getBlockedEitherWay(actorIdStr);
      const remaining = await storyCommentCollec
        .find({ storyId: sid }, { projection: { userId: 1 } })
        .toArray();
      const commentCount = remaining.filter((c) => !blockedSet.has(String(c.userId))).length;

      return res.json({ ok: true, deletedId: String(comment._id), commentCount });
    } catch (err) {
      return res.status(500).send(err.message || "Could not delete comment.");
    }
  });

  /**
   * POST /stories/:storyId/reshare — Mentioned Student/Faculty/Admin reshares an active story to their own story.
   */
  router.post("/:storyId/reshare", auth, async (req, res) => {
    let copiedStorageKey = null;
    try {
      if (!getStoryCommentCollec) {
        return res.status(501).send("Story resharing is unavailable.");
      }
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const now = nowProvider();
      const original = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!original) {
        return res.status(404).send("Story not found.");
      }
      if (isExpired(original, now)) {
        return res.status(410).send("Cannot reshare an expired story.");
      }

      const actorIdStr = String(req.user.id);
      const origOwnerStr = String(original.userId);
      if (actorIdStr === origOwnerStr) {
        return res.status(400).send("You cannot reshare your own story.");
      }

      const [origOwner, blockedSet] = await Promise.all([
        getUserCollec().findOne(
          {
            _id: ObjectId.isValid(origOwnerStr) ? new ObjectId(origOwnerStr) : origOwnerStr,
          },
          {
            projection: {
              fullname: 1,
              fullName: 1,
              isPrivate: 1,
              emailVerified: 1,
              accountStatus: 1,
            },
          }
        ),
        getBlockedEitherWay(actorIdStr),
      ]);

      const access = await authorizeStoryViewer({
        viewerId: actorIdStr,
        owner: origOwner,
        blockedSet,
        followCollec: getFollowCollec(),
        ObjectIdCtor: ObjectId,
      });
      if (!access.allowed) {
        return res.status(access.status).send(access.message);
      }

      const origSid = String(original._id);
      const mentionComments = await getStoryCommentCollec()
        .find({ storyId: origSid }, { projection: { userId: 1, mentions: 1 } })
        .toArray();
      const wasMentioned = mentionComments.some(
        (c) =>
          !blockedSet.has(String(c.userId)) &&
          Array.isArray(c.mentions) &&
          c.mentions.some((m) => String(m.userId) === actorIdStr)
      );
      if (!wasMentioned) {
        return res.status(403).send("You can only reshare a story where you were @mentioned.");
      }

      const newStoryObjId = new ObjectId();
      const newStoryIdStr = newStoryObjId.toString();
      if (!storage?.copyMedia || !original.storageKey) {
        return res.status(500).send("Story media storage could not copy this story.");
      }

      const copied = await storage.copyMedia(
        original.storageKey,
        newStoryIdStr,
        original.mimeType
      );
      copiedStorageKey = copied.storageKey;

      const expiresAt = new Date(now.getTime() + config.STORY_TTL_MS);
      const origOwnerName = origOwner?.fullname || origOwner?.fullName || "Campus User";
      const rawCaption = typeof req.body?.caption === "string" ? req.body.caption.trim() : "";
      const caption = rawCaption
        ? rawCaption.slice(0, config.STORY_MAX_CAPTION_LENGTH)
        : (original.caption || "").slice(0, config.STORY_MAX_CAPTION_LENGTH);

      const newDoc = {
        _id: newStoryObjId,
        userId: actorIdStr,
        mediaType: original.mediaType,
        mimeType: original.mimeType,
        mediaUrl: `/stories/${newStoryIdStr}/media`,
        storageKey: copied.storageKey,
        fileSize: copied.fileSize,
        durationSec: original.durationSec ?? null,
        caption,
        resharedFrom: {
          storyId: origSid,
          ownerId: origOwnerStr,
          ownerName: origOwnerName,
        },
        createdAt: now,
        expiresAt,
      };

      await getStoryCollec().insertOne(newDoc);
      return res.status(201).json({
        story: formatStoryItem(newDoc, {
          viewed: false,
          isOwner: true,
          viewCount: 0,
          likeCount: 0,
          likedByMe: false,
          commentCount: 0,
          mentionedMe: false,
          isExpired: false,
        }),
      });
    } catch (err) {
      if (copiedStorageKey && storage?.deleteMedia) {
        try {
          await storage.deleteMedia(copiedStorageKey);
        } catch {
          // Best-effort cleanup
        }
      }
      if (err && err.code === "ENOENT") {
        return res
          .status(410)
          .send("The original story's media is no longer available, so it can't be added to your story.");
      }
      return res.status(500).send("Could not reshare story.");
    }
  });

  /**
   * DELETE /stories/:storyId — Delete an active or archived story (owner or Admin only).
   */
  router.delete("/:storyId", auth, async (req, res) => {
    try {
      const { storyId } = req.params;
      if (!ObjectId.isValid(storyId)) {
        return res.status(400).send("Invalid story ID.");
      }

      const story = await getStoryCollec().findOne({ _id: new ObjectId(storyId) });
      if (!story) {
        return res.status(404).send("Story not found.");
      }

      const isOwner = String(story.userId) === String(req.user.id);
      const isAdmin = req.user.role === "Admin";
      if (!isOwner && !isAdmin) {
        return res.status(403).send("You can only delete your own stories.");
      }

      const sid = String(story._id);
      const deletes = [
        getStoryCollec().deleteOne({ _id: story._id }),
        getStoryViewCollec().deleteMany({ storyId: sid }),
      ];
      if (getStoryLikeCollec) {
        deletes.push(getStoryLikeCollec().deleteMany({ storyId: sid }));
      }
      if (getStoryCommentCollec) {
        deletes.push(getStoryCommentCollec().deleteMany({ storyId: sid }));
      }
      await Promise.all(deletes);

      if (story.storageKey && storage?.deleteMedia) {
        try {
          await storage.deleteMedia(story.storageKey);
        } catch (err) {
          console.error(`[Stories] Failed to unlink story file ${story.storageKey}:`, err.message);
        }
      }

      return res.json({ ok: true, deletedId: sid });
    } catch (err) {
      return res.status(500).send(err.message || "Could not delete story.");
    }
  });

  // Router-scoped upload error handler so Multer limits don't collide with post image errors
  router.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(413).send("Selected media file exceeds the story upload size limit.");
      }
      return res.status(400).send("Only one story media file can be uploaded at a time.");
    }
    if (err && err.status) {
      return res.status(err.status).send(err.message);
    }
    return next(err);
  });

  return router;
}

module.exports = {
  createStoriesRouter,
};
