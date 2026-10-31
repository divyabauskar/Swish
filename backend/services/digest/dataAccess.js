const { ObjectId } = require("mongodb");
const { getPostCollec, getUserCollec, getDigestCollec } = require("../../config/db");

// Database queries for digest
const mongoDataAccess = {
  // Stored digest keys
  async getAllDigestWeekKeys() {
    const collec = getDigestCollec();
    const digests = await collec.find({}, { projection: { weekKey: 1 } }).toArray();
    return new Set(digests.map((d) => d.weekKey));
  },

  // Get single digest
  async getDigestByWeekKey(weekKey) {
    const collec = getDigestCollec();
    return await collec.findOne({ weekKey });
  },

  // Save digest document
  async saveDigest(digestDoc, options = {}) {
    const collec = getDigestCollec();
    const { weekKey } = digestDoc;

    if (options.overwrite) {
      await collec.replaceOne({ weekKey }, digestDoc, { upsert: true });
    } else {
      await collec.updateOne(
        { weekKey },
        { $setOnInsert: digestDoc },
        { upsert: true }
      );
    }
  },

  // Historical reaction ages
  async getHistoricalReactionAges(calibrationWindows, maxAgeHours) {
    if (!calibrationWindows || calibrationWindows.length === 0) {
      return [];
    }

    const postCollec = getPostCollec();
    const userCollec = getUserCollec();

    const activeUsers = await userCollec
      .find(
        { accountStatus: "active" },
        { projection: { _id: 1, role: 1 } }
      )
      .toArray();

    const activeUserSet = new Set(activeUsers.map((u) => u._id.toString()));
    const studentUserSet = new Set(
      activeUsers
        .filter((u) => (u.role || "").toLowerCase() === "student")
        .map((u) => u._id.toString())
    );

    const windowOrConditions = calibrationWindows.map((win) => ({
      createdAt: { $gte: win.windowStart, $lt: win.windowEnd },
    }));

    const eligiblePosts = await postCollec
      .find(
        {
          $or: windowOrConditions,
          archived: { $ne: true },
          flagged: { $ne: true },
        },
        {
          projection: {
            _id: 1,
            authorId: 1,
            authorRole: 1,
            createdAt: 1,
            likes: 1,
            likeEvents: 1,
            comments: 1,
          },
        }
      )
      .toArray();

    const pooledAges = [];

    for (const post of eligiblePosts) {
      const authorStr = post.authorId ? post.authorId.toString() : null;
      if (!authorStr || !activeUserSet.has(authorStr)) continue;

      const role = (post.authorRole || "").toLowerCase();
      if (role !== "student") continue;

      const likes = Array.isArray(post.likes) ? post.likes : [];
      const likeEvents = Array.isArray(post.likeEvents) ? post.likeEvents : [];
      const eventUserSet = new Set(
        likeEvents.map((e) => (e && e.user ? e.user.toString() : null)).filter(Boolean)
      );

      let integrityFailed = false;
      for (const liker of likes) {
        const likerStr = liker ? (liker._id ? liker._id.toString() : liker.toString()) : null;
        if (likerStr && !eventUserSet.has(likerStr)) {
          integrityFailed = true;
          break;
        }
      }
      if (integrityFailed) continue;

      const postCreatedAtMs = new Date(post.createdAt).getTime();

      const earliestLikeByUser = new Map();
      for (const ev of likeEvents) {
        if (!ev || !ev.user || !ev.at) continue;
        const uStr = ev.user.toString();
        if (uStr === authorStr || !activeUserSet.has(uStr)) continue;

        const atMs = new Date(ev.at).getTime();
        const ageHours = (atMs - postCreatedAtMs) / 36e5;
        if (ageHours < 0 || ageHours > maxAgeHours) continue;

        if (!earliestLikeByUser.has(uStr) || ageHours < earliestLikeByUser.get(uStr)) {
          earliestLikeByUser.set(uStr, ageHours);
        }
      }

      for (const age of earliestLikeByUser.values()) {
        pooledAges.push(age);
      }

      const comments = Array.isArray(post.comments) ? post.comments : [];
      const earliestCommentByUser = new Map();
      for (const c of comments) {
        if (!c || !c.authorId || !c.createdAt || c.flagged === true) continue;
        const uStr = c.authorId._id ? c.authorId._id.toString() : c.authorId.toString();
        if (uStr === authorStr || !activeUserSet.has(uStr)) continue;

        const atMs = new Date(c.createdAt).getTime();
        const ageHours = (atMs - postCreatedAtMs) / 36e5;
        if (ageHours < 0 || ageHours > maxAgeHours) continue;

        if (!earliestCommentByUser.has(uStr) || ageHours < earliestCommentByUser.get(uStr)) {
          earliestCommentByUser.set(uStr, ageHours);
        }
      }

      for (const age of earliestCommentByUser.values()) {
        pooledAges.push(age);
      }
    }

    return pooledAges;
  },

  // Eligible posts in window
  async getEligiblePostsData(windowStart, windowEnd) {
    const postCollec = getPostCollec();
    const userCollec = getUserCollec();

    const users = await userCollec
      .find({}, { projection: { _id: 1, role: 1, accountStatus: 1, department: 1 } })
      .toArray();

    const activeUserIds = new Set();
    const authorRoleMap = {};
    const authorDeptMap = {};

    for (const u of users) {
      const idStr = u._id.toString();
      if (u.accountStatus === "active") {
        activeUserIds.add(idStr);
      }
      authorRoleMap[idStr] = u.role || "";
      authorDeptMap[idStr] = u.department || "";
    }

    const posts = await postCollec
      .find({
        createdAt: { $gte: windowStart, $lt: windowEnd },
        archived: { $ne: true },
        flagged: { $ne: true },
      })
      .toArray();

    return { posts, activeUserIds, authorRoleMap, authorDeptMap };
  },

  // Department activity in window
  async getDepartmentParticipationData(windowStart, windowEnd) {
    const postCollec = getPostCollec();
    const userCollec = getUserCollec();

    const activeStudents = await userCollec
      .find(
        {
          role: { $regex: /^student$/i },
          accountStatus: "active",
          department: { $exists: true, $ne: null, $nin: ["", " "] },
        },
        { projection: { _id: 1, department: 1 } }
      )
      .toArray();

    const totalRegisteredStudents = activeStudents.length;

    const studentDeptMap = new Map();
    const deptRegisteredCounts = new Map();

    for (const s of activeStudents) {
      const deptName = s.department.trim();
      studentDeptMap.set(s._id.toString(), deptName);
      deptRegisteredCounts.set(deptName, (deptRegisteredCounts.get(deptName) || 0) + 1);
    }

    const studentUserIds = activeStudents.map((s) => s._id);

    const postsInWindow = await postCollec
      .find({
        createdAt: { $gte: windowStart, $lt: windowEnd },
        authorId: { $in: studentUserIds },
        archived: { $ne: true },
      })
      .toArray();

    let campusFlaggedPostsCount = 0;
    let campusTotalPostsCount = 0;

    const deptTotalPosts = new Map();
    const deptFlaggedPosts = new Map();
    const deptCleanActiveStudents = new Map();

    for (const [dept] of deptRegisteredCounts) {
      deptCleanActiveStudents.set(dept, new Set());
    }

    for (const p of postsInWindow) {
      const aId = p.authorId ? p.authorId.toString() : null;
      const dept = studentDeptMap.get(aId);
      if (!dept) continue;

      campusTotalPostsCount++;
      deptTotalPosts.set(dept, (deptTotalPosts.get(dept) || 0) + 1);

      if (p.flagged === true) {
        campusFlaggedPostsCount++;
        deptFlaggedPosts.set(dept, (deptFlaggedPosts.get(dept) || 0) + 1);
      } else {
        deptCleanActiveStudents.get(dept).add(aId);
      }
    }

    const cleanPostsWithComments = await postCollec
      .find({
        flagged: { $ne: true },
        archived: { $ne: true },
        "comments.createdAt": { $gte: windowStart, $lt: windowEnd },
      })
      .toArray();

    for (const p of cleanPostsWithComments) {
      const comments = Array.isArray(p.comments) ? p.comments : [];
      for (const c of comments) {
        if (!c || !c.authorId || !c.createdAt || c.flagged === true) continue;
        const cTime = new Date(c.createdAt).getTime();
        if (cTime < windowStart.getTime() || cTime >= windowEnd.getTime()) continue;

        const cAuthorStr = c.authorId._id ? c.authorId._id.toString() : c.authorId.toString();
        const dept = studentDeptMap.get(cAuthorStr);
        if (dept && deptCleanActiveStudents.has(dept)) {
          deptCleanActiveStudents.get(dept).add(cAuthorStr);
        }
      }
    }

    const campusFlagRate =
      campusTotalPostsCount > 0 ? campusFlaggedPostsCount / campusTotalPostsCount : 0;

    const departmentStats = [];
    for (const [deptName, registered] of deptRegisteredCounts.entries()) {
      departmentStats.push({
        name: deptName,
        registered,
        cleanActive: deptCleanActiveStudents.get(deptName)?.size || 0,
        totalPosts: deptTotalPosts.get(deptName) || 0,
        flaggedPosts: deptFlaggedPosts.get(deptName) || 0,
      });
    }

    return {
      departmentStats,
      totalRegisteredStudents,
      campusFlagRate,
    };
  },

  // Posts by id
  async getLivePostsByIds(postIds, windowStart, windowEnd) {
    const postCollec = getPostCollec();
    const userCollec = getUserCollec();

    const objectIds = postIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const posts = await postCollec.find({ _id: { $in: objectIds } }).toArray();

    const authorIds = posts.map((p) => p.authorId).filter(Boolean);
    const users = await userCollec
      .find({ _id: { $in: authorIds } }, { projection: { _id: 1, role: 1, accountStatus: 1, department: 1 } })
      .toArray();

    const activeUserIds = new Set();
    const authorRoleMap = {};
    const authorDeptMap = {};

    for (const u of users) {
      const idStr = u._id.toString();
      if (u.accountStatus === "active") activeUserIds.add(idStr);
      authorRoleMap[idStr] = u.role || "";
      authorDeptMap[idStr] = u.department || "";
    }

    return { posts, activeUserIds, authorRoleMap, authorDeptMap };
  },

  // Live department stats
  async getLiveDepartmentsData(departmentNames, windowStart, windowEnd) {
    const { departmentStats, campusFlagRate } =
      await this.getDepartmentParticipationData(windowStart, windowEnd);

    const targetSet = new Set(departmentNames);
    const liveStats = departmentStats.filter((d) => targetSet.has(d.name));

    return {
      liveStats,
      liveCampusFlagRate: campusFlagRate,
    };
  },

  // User seen status
  async getUserLastSeenWeekKey(userId) {
    const userCollec = getUserCollec();
    const objId = ObjectId.isValid(userId) ? new ObjectId(userId) : userId;
    const user = await userCollec.findOne(
      { _id: objId },
      { projection: { lastSeenDigestWeekKey: 1 } }
    );
    return user?.lastSeenDigestWeekKey || null;
  },

  async setUserLastSeenWeekKey(userId, weekKey) {
    const userCollec = getUserCollec();
    const objId = ObjectId.isValid(userId) ? new ObjectId(userId) : userId;
    await userCollec.updateOne(
      { _id: objId },
      { $set: { lastSeenDigestWeekKey: weekKey } }
    );
  },
};

module.exports = mongoDataAccess;
