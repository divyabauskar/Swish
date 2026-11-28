require("dotenv").config();

let express = require("express");
let cors = require("cors");
let cookieParser = require("cookie-parser");
let bcrypt = require("bcryptjs");
let jwt = require("jsonwebtoken");
let { ObjectId } = require("mongodb");
let {
  connectDB,
  getUserCollec,
  getPostCollec,
  getFollowCollec,
  getNotifCollec,
  getCampusChatCollec,
  getConfessionCollec,
} = require("./config/db");
const http = require("http");
const { Server } = require("socket.io");
const digestRouter = require("./routes/digest");
const { invalidateLiveDigest } = require("./services/digest/revalidation");
const { startDigestScheduler } = require("./services/digest/scheduler");
const digestDataAccess = require("./services/digest/dataAccess");

let app = express();
let SECRET = process.env.JWT_SECRET;

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));
app.use(cookieParser());
app.use(cors({ origin: "http://localhost:5173", credentials: true }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "http://localhost:5173",
    credentials: true,
  },
});

// Socket.IO JWT cookie authentication
io.use((socket, next) => {
  try {
    const cookieHeader = socket.handshake.headers.cookie || "";
    const tokenCookie = cookieHeader
      .split("; ")
      .find((row) => row.startsWith("token="));
    const token = tokenCookie ? tokenCookie.split("=")[1] : null;

    if (!token) return next(new Error("Authentication error"));

    jwt.verify(token, SECRET, (err, decoded) => {
      if (err) return next(new Error("Authentication error"));
      socket.user = decoded;
      next();
    });
  } catch (err) {
    next(new Error("Authentication error"));
  }
});

// Socket.IO Campus Connect events
io.on("connection", (socket) => {
  const chatRoom = `campus-${socket.user.role || "Student"}`;
  socket.join(chatRoom);
  socket.on("campus_message", async (data) => {
    try {
      const text = data?.text?.trim() || "";
      const image = data?.image || null;
      if (!text && !image) return;

      const userCollec = getUserCollec();
      const campusChatCollec = getCampusChatCollec();

      const senderUser = await userCollec.findOne({ _id: new ObjectId(socket.user.id) });
      if (!senderUser) return;
      if (senderUser.accountStatus === "suspended") {
        socket.emit("chat_error", "Your account is suspended and cannot send messages");
        return;
      }

      const newMessage = {
        senderId: new ObjectId(socket.user.id),
        senderName: senderUser.fullname || "Campus User",
        senderPhoto: senderUser.profilePhoto || "",
        senderRole: senderUser.role || "Student",
        text,
        image,
        reactions: {},
        createdAt: new Date(),
      };

      const result = await campusChatCollec.insertOne(newMessage);
      io.to(chatRoom).emit("campus_message", { ...newMessage, _id: result.insertedId });
    } catch (err) {
      console.error("CampusConnect message error:", err);
    }
  });

  socket.on("campus_message_edit", async ({ messageId, text }) => {
    try {
      const trimmed = text?.trim();
      if (!trimmed || !ObjectId.isValid(messageId)) return;

      const campusChatCollec = getCampusChatCollec();
      const editedAt = new Date();

      const res = await campusChatCollec.updateOne(
        { _id: new ObjectId(messageId), senderId: new ObjectId(socket.user.id), unsent: { $ne: true } },
        { $set: { text: trimmed, editedAt } }
      );

      if (res.modifiedCount > 0) {
        io.to(chatRoom).emit("campus_message_updated", { messageId, text: trimmed, editedAt });
      }
    } catch (err) {
      console.error("CampusConnect edit error:", err);
    }
  });

  socket.on("campus_message_unsend", async ({ messageId }) => {
    try {
      if (!ObjectId.isValid(messageId)) return;

      const campusChatCollec = getCampusChatCollec();
      const res = await campusChatCollec.updateOne(
        { _id: new ObjectId(messageId), senderId: new ObjectId(socket.user.id) },
        { $set: { text: "", image: null, unsent: true } }
      );

      if (res.modifiedCount > 0) {
        io.to(chatRoom).emit("campus_message_removed", { messageId });
      }
    } catch (err) {
      console.error("CampusConnect unsend error:", err);
    }
  });

  socket.on("campus_message_react", async ({ messageId, emoji }) => {
    try {
      if (!ObjectId.isValid(messageId) || !emoji) return;

      const campusChatCollec = getCampusChatCollec();
      const msg = await campusChatCollec.findOne({ _id: new ObjectId(messageId) });
      if (!msg || msg.unsent) return;

      const reactions = msg.reactions || {};
      const currentUsers = reactions[emoji] || [];
      const userIdStr = socket.user.id;

      reactions[emoji] = currentUsers.includes(userIdStr)
        ? currentUsers.filter((id) => id !== userIdStr)
        : [...currentUsers, userIdStr];

      if (reactions[emoji].length === 0) delete reactions[emoji];

      await campusChatCollec.updateOne(
        { _id: new ObjectId(messageId) },
        { $set: { reactions } }
      );

      io.to(chatRoom).emit("campus_message_reactions", { messageId, reactions });
    } catch (err) {
      console.error("CampusConnect react error:", err);
    }
  });
});

function auth(req, res, next) {
  let token = req.cookies.token;
  if (!token) return res.status(401).send("Not logged in");

  jwt.verify(token, SECRET, (err, decoded) => {
    if (err) return res.status(401).send("Invalid token");
    req.user = decoded;
    next();
  });
}

function requireAdmin(req, res, next) {
  if (req.user.role !== "Admin") {
    return res.status(403).send("Admin access only");
  }
  next();
}

function requireFacultyOrAdmin(req, res, next) {
  if (req.user.role !== "Admin" && req.user.role !== "Faculty") {
    return res.status(403).send("Faculty or Admin access only");
  }
  next();
}

async function canViewUserPosts(viewerId, author) {
  if (!author?.isPrivate || String(viewerId) === String(author._id)) return true;
  const follow = await getFollowCollec().findOne({
    followerId: { $in: [new ObjectId(viewerId), String(viewerId)] },
    followingId: { $in: [author._id, String(author._id)] },
    status: "accepted",
  });
  return Boolean(follow);
}

async function filterPostsForViewer(posts, viewerId) {
  if (!posts.length) return posts;
  const authorIds = [...new Map(posts.filter((post) => post.authorId).map((post) => [String(post.authorId), ObjectId.isValid(post.authorId) ? new ObjectId(post.authorId) : post.authorId])).values()];
  const privateAuthors = await getUserCollec().find({ _id: { $in: authorIds }, isPrivate: true }, { projection: { _id: 1 } }).toArray();
  if (!privateAuthors.length) return posts;
  const privateIds = privateAuthors.map((user) => user._id);
  const currentIds = [new ObjectId(viewerId), String(viewerId)];
  const follows = await getFollowCollec().find({ followerId: { $in: currentIds }, followingId: { $in: privateIds }, status: "accepted" }).toArray();
  const allowed = new Set([String(viewerId), ...follows.map((follow) => String(follow.followingId))]);
  return posts.filter((post) => !privateIds.some((id) => String(id) === String(post.authorId)) || allowed.has(String(post.authorId)));
}

app.get("/confessions", auth, async (req, res) => {
  try {
    const confessions = await getConfessionCollec()
      .find({}, { projection: { text: 1, createdAt: 1 } })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    res.send(confessions);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/confessions", auth, async (req, res) => {
  try {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) return res.status(400).send("Please write a confession first.");
    if (text.length > 1000) return res.status(400).send("Confessions must be 1000 characters or fewer.");

    const confession = { text, createdAt: new Date() };
    const result = await getConfessionCollec().insertOne(confession);
    res.status(201).send({ ...confession, _id: result.insertedId });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/register", async (req, res) => {
  try {
    const userCollec = getUserCollec();
    req.body.password = bcrypt.hashSync(req.body.password, 10);
    req.body.accountStatus = req.body.role === "Faculty" ? "pending" : "active";
    await userCollec.insertOne(req.body);
    res.send("Signup successful");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/login", async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let { email, password } = req.body;

    let obj = await userCollec.findOne({ email });
    if (!obj) return res.status(400).send("User not found");

    let ok = bcrypt.compareSync(password, obj.password);
    if (!ok) return res.status(400).send("Password incorrect");

    if (obj.role === "Faculty" && obj.accountStatus === "pending") {
      return res.status(403).send("Your account is pending admin approval");
    }

    if (obj.accountStatus === "suspended") {
      return res.status(403).send("Your account has been suspended");
    }

    let token = jwt.sign({ id: obj._id, role: obj.role }, SECRET, { expiresIn: "1d" });
    res.cookie("token", token, { httpOnly: true, maxAge: 24 * 60 * 60 * 1000 });

    res.send({ message: "Login Successful", role: obj.role });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

async function syncUserFollowCounts(userId) {
  try {
    const followCollec = getFollowCollec();
    const userCollec = getUserCollec();
    const uId = new ObjectId(userId);

    const followerCount = await followCollec.countDocuments({
      followingId: { $in: [uId, uId.toString()] },
      status: "accepted",
    });
    const followingCount = await followCollec.countDocuments({
      followerId: { $in: [uId, uId.toString()] },
      status: "accepted",
    });

    await userCollec.updateOne(
      { _id: uId },
      {
        $set: {
          followerCount,
          followingCount,
          followers: followerCount,
          following: followingCount,
        },
      }
    );

    return { followerCount, followingCount };
  } catch (err) {
    console.error("Error syncing follow counts for user:", userId, err);
    return { followerCount: 0, followingCount: 0 };
  }
}

app.get("/profile", auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const postCollec = getPostCollec();

    let _id = new ObjectId(req.user.id);
    const { followerCount, followingCount } = await syncUserFollowCounts(_id);
    let obj = await userCollec.findOne({ _id }, { projection: { password: 0 } });
    if (!obj) return res.status(404).send("User not found");

    const postCount = await postCollec.countDocuments({ authorId: _id, archived: { $ne: true } });

    res.send({ ...obj, followerCount, followingCount, following: followingCount, followers: followerCount, postCount, relationshipStatus: "self" });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/profile/:userId", auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const followCollec = getFollowCollec();
    const postCollec = getPostCollec();

    if (!ObjectId.isValid(req.params.userId)) {
      return res.status(400).send("Invalid user ID");
    }

    const targetId = new ObjectId(req.params.userId);
    const currentUserId = new ObjectId(req.user.id);

    const { followerCount, followingCount } = await syncUserFollowCounts(targetId);
    const user = await userCollec.findOne({ _id: targetId }, { projection: { password: 0 } });
    if (!user) return res.status(404).send("User not found");

    const postCount = await postCollec.countDocuments({ authorId: targetId, archived: { $ne: true } });

    let relationshipStatus = "none";
    if (req.user.id === req.params.userId) {
      relationshipStatus = "self";
    } else {
      const followDoc = await followCollec.findOne({
        followerId: { $in: [currentUserId, req.user.id] },
        followingId: { $in: [targetId, req.params.userId] },
      });
      if (followDoc) {
        if (followDoc.status === "accepted") relationshipStatus = "following";
        else if (followDoc.status === "pending") relationshipStatus = "requested";
      } else {
        const reverseDoc = await followCollec.findOne({
          followerId: { $in: [targetId, req.params.userId] },
          followingId: { $in: [currentUserId, req.user.id] },
          status: "accepted",
        });
        if (reverseDoc) relationshipStatus = "follow_back";
      }
    }

    res.send({ ...user, followerCount, followingCount, following: followingCount, followers: followerCount, postCount, relationshipStatus });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/logout", (req, res) => {
  res.clearCookie("token");
  res.send("Logged out successfully");
});

app.patch("/settings/privacy", auth, async (req, res) => {
  if (typeof req.body?.isPrivate !== "boolean") return res.status(400).send("isPrivate must be boolean");
  await getUserCollec().updateOne({ _id: new ObjectId(req.user.id) }, { $set: { isPrivate: req.body.isPrivate } });
  res.send({ isPrivate: req.body.isPrivate });
});

app.get("/settings/blocked", auth, async (req, res) => {
  const ids = (await getUserCollec().findOne({ _id: new ObjectId(req.user.id) }))?.blockedUserIds || [];
  const parsed = ids.map((id) => ObjectId.isValid(id) ? new ObjectId(id) : id);
  const users = await getUserCollec().find({ _id: { $in: parsed } }, { projection: { fullname: 1, profilePhoto: 1 } }).toArray();
  res.send(users);
});

app.delete("/settings/blocked/:userId", auth, async (req, res) => {
  await getUserCollec().updateOne({ _id: new ObjectId(req.user.id) }, { $pull: { blockedUserIds: req.params.userId } });
  res.send({ success: true });
});

app.get("/settings/posts/:kind", auth, async (req, res) => {
  const id = new ObjectId(req.user.id);
  const user = await getUserCollec().findOne({ _id: id });
  let filter;
  if (req.params.kind === "liked") filter = { likes: { $in: [id, req.user.id] } };
  else if (req.params.kind === "saved") filter = { _id: { $in: (user?.savedPostIds || []).map((x) => ObjectId.isValid(x) ? new ObjectId(x) : x) } };
  else return res.status(404).send("Unknown collection");
  const posts = await getPostCollec().find(filter).sort({ createdAt: -1 }).limit(100).toArray();
  res.send(await filterPostsForViewer(posts, req.user.id));
});

app.get("/admin/students", auth, requireFacultyOrAdmin, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let filter = { role: "Student" };
    if (req.query.department) filter.department = req.query.department;
    if (req.query.status) filter.accountStatus = req.query.status;

    let students = await userCollec.find(filter, { projection: { password: 0 } }).toArray();
    res.send(students);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/admin/faculty", auth, requireAdmin, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let filter = { role: "Faculty" };
    if (req.query.status) filter.accountStatus = req.query.status;
    if (req.query.department) filter.department = req.query.department;

    let faculty = await userCollec.find(filter, { projection: { password: 0 } }).toArray();
    res.send(faculty);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/admin/approve/:id", auth, requireAdmin, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let _id = new ObjectId(req.params.id);
    await userCollec.updateOne({ _id }, { $set: { accountStatus: "active" } });
    res.send("Faculty approved successfully");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/admin/suspend/:id", auth, requireFacultyOrAdmin, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let _id = new ObjectId(req.params.id);

    if (req.user.role === "Faculty") {
      let target = await userCollec.findOne({ _id });
      if (!target || target.role !== "Student") {
        return res.status(403).send("Faculty can only suspend student accounts");
      }
    }

    await userCollec.updateOne({ _id }, { $set: { accountStatus: "suspended" } });
    res.send("Suspended Successfully");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/admin/reactivate/:id", auth, requireFacultyOrAdmin, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let _id = new ObjectId(req.params.id);

    if (req.user.role === "Faculty") {
      let target = await userCollec.findOne({ _id });
      if (!target || target.role !== "Student") {
        return res.status(403).send("Faculty can only reactivate student accounts");
      }
    }

    await userCollec.updateOne({ _id }, { $set: { accountStatus: "active" } });
    res.send("Reactivated Successfully");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/admin/promote/:id", auth, requireAdmin, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let _id = new ObjectId(req.params.id);
    await userCollec.updateOne({ _id }, { $set: { role: "Admin" } });
    res.send("Faculty Promoted To Admin Successfully");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/profile/update", auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let _id = new ObjectId(req.user.id);

    let allowedUpdates = {};
    if (req.body.profilePhoto) allowedUpdates.profilePhoto = req.body.profilePhoto;
    if (req.body.fullname) allowedUpdates.fullname = req.body.fullname;
    if (req.body.bio !== undefined) allowedUpdates.bio = req.body.bio;
    if (req.body.department) allowedUpdates.department = req.body.department;
    if (req.body.year) allowedUpdates.year = req.body.year;

    await userCollec.updateOne({ _id }, { $set: allowedUpdates });
    res.send("Profile updated successfully");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post(["/createPost", "/post"], auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const userCollec = getUserCollec();

    if (!req.user?.id || !ObjectId.isValid(req.user.id)) {
      return res.status(401).send("Invalid user session. Please log in again.");
    }

    const authorObjectId = new ObjectId(req.user.id);
    const authorUser = await userCollec.findOne({ _id: authorObjectId });

    const caption = req.body.caption?.trim() || "";
    const title = req.body.title?.trim() || "";

    if (!caption && !req.body.images?.length && !req.body.image) {
      return res.status(400).send("Post must contain text or at least one image.");
    }

    const newPost = {
      title,
      caption,
      category: req.body.category || "general",
      location: req.body.location || "",
      driveLink: req.body.driveLink || "",
      images: req.body.images || (req.body.image ? [req.body.image] : []),
      song: req.body.song || "",
      poll: req.body.poll || null,
      archived: false,
      flagged: false,
      authorId: authorObjectId,
      authorName: authorUser?.fullname || "Campus User",
      authorPhoto: authorUser?.profilePhoto || "",
      authorRole: authorUser?.role || req.user.role || "Student",
      createdAt: new Date(),
    };

    const result = await postCollec.insertOne(newPost);
    res.status(201).json({ ...newPost, _id: result.insertedId });
  } catch (err) {
    console.error(">>> ERROR CREATING POST:", err);
    res.status(500).send(err.message);
  }
});

app.get(["/getPosts", "/post"], auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const posts = await postCollec.find({ archived: { $ne: true } }).sort({ createdAt: -1 }).toArray();
    res.send(await filterPostsForViewer(posts, req.user.id));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/events", auth, async (req, res) => {
  try {
    const posts = await getPostCollec().find({ poll: { $ne: null }, archived: { $ne: true } }).sort({ createdAt: -1 }).limit(100).toArray();
    res.send(await filterPostsForViewer(posts, req.user.id));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// EXPLORE: Trending Helpers & Endpoints

const PUBLIC_PROFILE_FIELDS = {
  fullname: 1,
  fullName: 1,
  profilePhoto: 1,
  department: 1,
  role: 1,
};

async function getExcludedUserIds() {
  const userCollec = getUserCollec();
  const excludedUsers = await userCollec
    .find(
      { accountStatus: { $in: ["suspended", "pending"] } },
      { projection: { _id: 1 } }
    )
    .toArray();

  if (!excludedUsers || excludedUsers.length === 0) {
    return [];
  }

  const excluded = [];
  const seen = new Set();
  for (const u of excludedUsers) {
    if (!u || !u._id) continue;
    const str = u._id.toString();
    if (!seen.has(str)) {
      seen.add(str);
      const objId = ObjectId.isValid(u._id) && !(u._id instanceof ObjectId)
        ? new ObjectId(u._id)
        : u._id;
      excluded.push(objId);
    }
  }
  return excluded;
}

function computeEngagement(post) {
  if (!post) return 0;
  const postAuthorIdStr = post.authorId ? post.authorId.toString() : null;

  const distinctLikers = new Set();
  if (Array.isArray(post.likes)) {
    for (const liker of post.likes) {
      if (!liker) continue;
      const likerIdStr = typeof liker === "object" && liker._id
        ? liker._id.toString()
        : typeof liker.toString === "function"
          ? liker.toString()
          : String(liker);
      if (!likerIdStr || likerIdStr === "[object Object]") continue;
      if (postAuthorIdStr && likerIdStr === postAuthorIdStr) continue;
      distinctLikers.add(likerIdStr);
    }
  }

  const distinctCommenters = new Set();
  if (Array.isArray(post.comments)) {
    for (const comment of post.comments) {
      if (!comment || !comment.authorId) continue;
      if (comment.flagged) continue;
      const commenterIdStr = typeof comment.authorId === "object" && comment.authorId._id
        ? comment.authorId._id.toString()
        : typeof comment.authorId.toString === "function"
          ? comment.authorId.toString()
          : String(comment.authorId);
      if (!commenterIdStr || commenterIdStr === "[object Object]") continue;
      if (postAuthorIdStr && commenterIdStr === postAuthorIdStr) continue;
      distinctCommenters.add(commenterIdStr);
    }
  }

  return distinctLikers.size + 2 * distinctCommenters.size;
}

function percentileThreshold(sortedAscendingScores, percentile = 0.7) {
  if (!Array.isArray(sortedAscendingScores) || sortedAscendingScores.length < 10) {
    return 0;
  }
  const len = sortedAscendingScores.length;
  const clampedPercentile = Math.min(1, Math.max(0, percentile));
  const index = Math.min(len - 1, Math.max(0, Math.floor(len * clampedPercentile)));
  return sortedAscendingScores[index];
}

async function getTrendingPosts(limit = 25) {
  const postCollec = getPostCollec();
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const excludedUserIds = await getExcludedUserIds();

  const recentEligible = await postCollec
    .find(
      {
        archived: { $ne: true },
        flagged: { $ne: true },
        createdAt: { $gte: sevenDaysAgo },
        authorId: { $exists: true, $nin: [null, ...excludedUserIds] },
      },
      {
        projection: {
          _id: 1,
          authorId: 1,
          createdAt: 1,
          likes: 1,
          "comments.authorId": 1,
          "comments.flagged": 1,
        },
      }
    )
    .toArray();

  const scored = recentEligible.map((post) => {
    const engagement = computeEngagement(post);
    const createdTimeMs = post.createdAt ? new Date(post.createdAt).getTime() : NaN;
    const hoursSincePosted = !isNaN(createdTimeMs)
      ? Math.max(0, (Date.now() - createdTimeMs) / 36e5)
      : 0;
    const trendScore = engagement / Math.pow(hoursSincePosted + 2, 1.5);
    return { ...post, engagement, trendScore };
  });

  const withEngagement = scored.filter((p) => p.engagement > 0);

  const engagementValues = withEngagement.map((p) => p.engagement).sort((a, b) => a - b);
  const dynamicEngagementThreshold = percentileThreshold(engagementValues, 0.7);

  const passingPosts = withEngagement.filter(
    (p) => p.engagement >= dynamicEngagementThreshold
  );

  passingPosts.sort((a, b) => {
    if (b.trendScore !== a.trendScore) {
      return b.trendScore - a.trendScore;
    }
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return (isNaN(timeB) ? 0 : timeB) - (isNaN(timeA) ? 0 : timeA);
  });

  const topPosts = passingPosts.slice(0, limit);
  if (topPosts.length === 0) return [];

  const winningIds = topPosts.map((p) => p._id);
  const fullPosts = await postCollec
    .find({ _id: { $in: winningIds } })
    .toArray();

  const postMap = new Map();
  fullPosts.forEach((p) => postMap.set(p._id.toString(), p));

  return winningIds
    .map((id) => postMap.get(id.toString()))
    .filter(Boolean)
    .map((p) => {
      const postObj = { ...p };
      delete postObj.engagement;
      delete postObj.trendScore;
      postObj.isTrending = true;
      return postObj;
    });
}

async function getTrendingPeople(currentUserId, limit = 15) {
  const userCollec = getUserCollec();
  const followCollec = getFollowCollec();
  const postCollec = getPostCollec();
  const cUserId = ObjectId.isValid(currentUserId) ? new ObjectId(currentUserId) : null;
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const authorStats = await postCollec
    .aggregate([
      {
        $match: {
          archived: { $ne: true },
          flagged: { $ne: true },
          authorId: { $exists: true, $ne: null },
          createdAt: { $gte: sevenDaysAgo },
        },
      },
      {
        $group: {
          _id: "$authorId",
          totalLikes: { $sum: { $size: { $ifNull: ["$likes", []] } } },
          totalComments: { $sum: { $size: { $ifNull: ["$comments", []] } } },
          postCount: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const statsMap = new Map();
  authorStats.forEach((s) => {
    if (s && s._id) {
      statsMap.set(s._id.toString(), {
        totalLikes: s.totalLikes,
        totalComments: s.totalComments,
        postCount: s.postCount,
        engagement: s.totalLikes + s.totalComments * 2,
      });
    }
  });

  const followerAgg = await followCollec
    .aggregate([
      { $match: { status: "accepted" } },
      {
        $group: {
          _id: { $toString: "$followingId" },
          followerCount: { $sum: 1 },
          recentGrowth: { $sum: { $cond: [{ $gte: [{ $ifNull: ["$updatedAt", "$createdAt"] }, sevenDaysAgo] }, 1, 0] } },
        },
      },
    ])
    .toArray();

  const followerMap = new Map();
  followerAgg.forEach((f) => {
    if (f && f._id) {
      followerMap.set(f._id, { followerCount: f.followerCount, recentGrowth: f.recentGrowth });
    }
  });

  const users = await userCollec
    .find(
      {
        ...(cUserId ? { _id: { $ne: cUserId } } : {}),
        accountStatus: { $nin: ["suspended", "pending"] },
      },
      { projection: PUBLIC_PROFILE_FIELDS }
    )
    .toArray();

  const candidates = users.map((user) => {
    const idStr = user._id ? user._id.toString() : "";
    const followData = followerMap.get(idStr) || { followerCount: 0, recentGrowth: 0 };
    const stats = statsMap.get(idStr) || { totalLikes: 0, totalComments: 0, postCount: 0, engagement: 0 };
    return { ...user, ...followData, ...stats };
  });

  const growingCandidates = candidates.filter((u) => u.recentGrowth > 0);

  const growthValues = growingCandidates.map((u) => u.recentGrowth).sort((a, b) => a - b);
  const dynamicGrowthThreshold = percentileThreshold(growthValues, 0.7);

  const trendingCandidates = growingCandidates.filter(
    (u) => u.recentGrowth >= dynamicGrowthThreshold
  );

  trendingCandidates.sort((a, b) => {
    if (b.recentGrowth !== a.recentGrowth) return b.recentGrowth - a.recentGrowth;
    if (b.followerCount !== a.followerCount) return b.followerCount - a.followerCount;
    return b.engagement - a.engagement;
  });

  const topCandidates = trendingCandidates.slice(0, limit);
  const topCandidateIds = topCandidates.map((u) => u._id).filter(Boolean);
  const topCandidateIdsStr = topCandidates.map((u) => u._id ? u._id.toString() : "").filter(Boolean);

  const cUserMatches = cUserId ? [cUserId, cUserId.toString()] : [];

  const myFollows = await followCollec
    .find({
      followerId: { $in: cUserMatches },
      followingId: { $in: [...topCandidateIds, ...topCandidateIdsStr] },
    })
    .toArray();

  const theirFollows = await followCollec
    .find({
      followerId: { $in: [...topCandidateIds, ...topCandidateIdsStr] },
      followingId: { $in: cUserMatches },
      status: "accepted",
    })
    .toArray();

  const myFollowMap = new Map();
  myFollows.forEach((f) => {
    if (f && f.followingId) {
      myFollowMap.set(f.followingId.toString(), f.status);
    }
  });

  const theirFollowSet = new Set();
  theirFollows.forEach((f) => {
    if (f && f.followerId) {
      theirFollowSet.add(f.followerId.toString());
    }
  });

  return topCandidates.map((user) => {
    const uId = user._id ? user._id.toString() : "";
    const myStatus = myFollowMap.get(uId);
    let relationshipStatus = "none";
    if (myStatus === "accepted") relationshipStatus = "following";
    else if (myStatus === "pending") relationshipStatus = "requested";
    else if (theirFollowSet.has(uId)) relationshipStatus = "follow_back";
    return { ...user, relationshipStatus };
  });
}

app.get("/explore/trending", auth, async (req, res) => {
  try {
    const [trendingPeople, trendingPosts] = await Promise.all([
      getTrendingPeople(req.user.id, 15),
      getTrendingPosts(25),
    ]);
    res.send({ trendingPeople, trendingPosts: await filterPostsForViewer(trendingPosts, req.user.id) });
  } catch (err) {
    console.error("Error in /explore/trending:", err);
    res.status(500).send(err.message);
  }
});

app.get(["/explore/posts", "/api/posts/trending", "/api/posts/explore/trending"], auth, async (req, res) => {
  try {
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = isNaN(parsedLimit) ? 25 : Math.min(Math.max(parsedLimit, 1), 50);
    const posts = await getTrendingPosts(limit);
    res.send(await filterPostsForViewer(posts, req.user.id));
  } catch (err) {
    console.error("Error in explore trending posts:", err);
    res.status(500).send(err.message);
  }
});

app.get(["/explore/profiles", "/api/profiles/trending"], auth, async (req, res) => {
  try {
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = isNaN(parsedLimit) ? 15 : Math.min(Math.max(parsedLimit, 1), 30);
    const profiles = await getTrendingPeople(req.user.id, limit);
    res.send(profiles);
  } catch (err) {
    console.error("Error in explore profiles:", err);
    res.status(500).send(err.message);
  }
});

app.get(["/users/search", "/api/users/search"], auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const followCollec = getFollowCollec();
    const currentUserId = new ObjectId(req.user.id);
    const q = req.query.q?.trim();

    if (!q) {
      return res.send([]);
    }

    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");

    const matches = await userCollec
      .find(
        {
          _id: { $ne: currentUserId },
          accountStatus: { $ne: "suspended" },
          $or: [
            { fullname: regex },
            { fullName: regex },
            { email: regex },
            { department: regex },
          ],
        },
        { projection: { password: 0 } }
      )
      .limit(25)
      .toArray();

    if (matches.length === 0) {
      return res.send([]);
    }

    const matchIds = matches.map((u) => u._id);

    const myFollows = await followCollec
      .find({
        followerId: currentUserId,
        followingId: { $in: matchIds },
      })
      .toArray();

    const theirFollows = await followCollec
      .find({
        followerId: { $in: matchIds },
        followingId: currentUserId,
        status: "accepted",
      })
      .toArray();

    const myFollowMap = new Map();
    myFollows.forEach((f) => myFollowMap.set(f.followingId.toString(), f.status));

    const theirFollowSet = new Set();
    theirFollows.forEach((f) => theirFollowSet.add(f.followerId.toString()));

    const results = matches.map((u) => {
      const uId = u._id.toString();
      const myStatus = myFollowMap.get(uId);
      let relationshipStatus = "none";

      if (myStatus === "accepted") {
        relationshipStatus = "following";
      } else if (myStatus === "pending") {
        relationshipStatus = "requested";
      } else if (theirFollowSet.has(uId)) {
        relationshipStatus = "follow_back";
      }

      return {
        ...u,
        followerCount: u.followerCount ?? u.followers ?? 0,
        followingCount: u.followingCount ?? u.following ?? 0,
        relationshipStatus,
      };
    });

    res.send(results);
  } catch (err) {
    console.error("Error in user search:", err);
    res.status(500).send(err.message);
  }
});

app.delete(["/deletePost/:id", "/post/:id"], auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const postId = new ObjectId(req.params.id);

    const post = await postCollec.findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");

    const isAuthor = post.authorId?.toString() === req.user.id;
    const isAdmin = req.user.role === "Admin";
    if (!isAuthor && !isAdmin) {
      return res.status(403).send("Not authorized to delete this post");
    }

    await postCollec.deleteOne({ _id: postId });
    try { invalidateLiveDigest(); } catch (e) { console.error("[CampusPulse] Invalidation error:", e); }
    res.send("Post deleted successfully");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch(["/archivePost/:id", "/post/:id/archive"], auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const postId = new ObjectId(req.params.id);

    const post = await postCollec.findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");

    const isAuthor = post.authorId?.toString() === req.user.id;
    if (!isAuthor) return res.status(403).send("Not authorized to archive this post");

    await postCollec.updateOne({ _id: postId }, { $set: { archived: true } });
    try { invalidateLiveDigest(); } catch (e) { console.error("[CampusPulse] Invalidation error:", e); }
    res.send("Post archived successfully");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/post/:id/like", auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const notifCollec = getNotifCollec();
    const userCollec = getUserCollec();
    const postId = new ObjectId(req.params.id);
    const userId = new ObjectId(req.user.id);

    const post = await postCollec.findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");

    const unlikeResult = await postCollec.findOneAndUpdate(
      { _id: postId, likes: userId },
      {
        $pull: {
          likes: userId,
          likeEvents: { user: userId },
        },
      },
      { returnDocument: "after" }
    );

    let liked;
    let updated;

    if (unlikeResult) {
      liked = false;
      updated = unlikeResult;

      await notifCollec.deleteMany({
        recipientId: post.authorId,
        senderId: userId,
        type: "like",
        postId: postId,
      });
    } else {
      const likeResult = await postCollec.findOneAndUpdate(
        { _id: postId, likes: { $ne: userId } },
        {
          $addToSet: { likes: userId },
          $push: { likeEvents: { user: userId, at: new Date() } },
        },
        { returnDocument: "after" }
      );

      liked = true;
      updated = likeResult || (await postCollec.findOne({ _id: postId }));

      const postAuthorIdStr = post.authorId?.toString();
      if (likeResult && postAuthorIdStr && postAuthorIdStr !== req.user.id) {
        const actorUser = await userCollec.findOne({ _id: userId });
        await notifCollec.insertOne({
          recipientId: post.authorId,
          senderId: userId,
          senderName: actorUser?.fullname || "Campus User",
          senderPhoto: actorUser?.profilePhoto || "",
          type: "like",
          postId: postId,
          status: "unread",
          createdAt: new Date(),
        });
      }
    }

    res.send({ liked, likeCount: updated.likes?.length || 0 });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/post/:id/comment", auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const userCollec = getUserCollec();
    const notifCollec = getNotifCollec();
    const postId = new ObjectId(req.params.id);

    const text = req.body.text?.trim();
    if (!text) return res.status(400).send("Comment text is required");

    const post = await postCollec.findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");

    const authorUser = await userCollec.findOne({ _id: new ObjectId(req.user.id) });

    const newComment = {
      _id: new ObjectId(),
      authorId: new ObjectId(req.user.id),
      authorName: authorUser?.fullname || "Campus User",
      text,
      createdAt: new Date(),
    };

    await postCollec.updateOne({ _id: postId }, { $push: { comments: newComment } });

    const postAuthorIdStr = post.authorId?.toString();
    if (postAuthorIdStr && postAuthorIdStr !== req.user.id) {
      await notifCollec.insertOne({
        recipientId: post.authorId,
        senderId: new ObjectId(req.user.id),
        senderName: authorUser?.fullname || "Campus User",
        senderPhoto: authorUser?.profilePhoto || "",
        type: "comment",
        postId: postId,
        commentText: text.slice(0, 100),
        status: "unread",
        createdAt: new Date(),
      });
    }

    res.status(201).send(newComment);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.delete("/post/:postId/comment/:commentId", auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const postId = new ObjectId(req.params.postId);
    const commentId = new ObjectId(req.params.commentId);

    const post = await postCollec.findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");

    const comment = (post.comments || []).find((c) => c._id?.toString() === req.params.commentId);
    if (!comment) return res.status(404).send("Comment not found");

    const isCommentAuthor = comment.authorId?.toString() === req.user.id;
    const isPostAuthor = post.authorId?.toString() === req.user.id;
    const isAdmin = req.user.role === "Admin";
    if (!isCommentAuthor && !isPostAuthor && !isAdmin) {
      return res.status(403).send("Not authorized to delete this comment");
    }

    await postCollec.updateOne({ _id: postId }, { $pull: { comments: { _id: commentId } } });
    try { invalidateLiveDigest(); } catch (e) { console.error("[CampusPulse] Invalidation error:", e); }
    res.send("Comment deleted");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/admin/posts", auth, requireAdmin, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    let posts = await postCollec.find({}).sort({ createdAt: -1 }).toArray();
    posts.sort((a, b) => (b.flagged ? 1 : 0) - (a.flagged ? 1 : 0));
    res.send(posts);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/post/:id/vote", auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const postId = new ObjectId(req.params.id);
    const userId = req.user.id;
    const optionIndex = req.body.optionIndex;

    const post = await postCollec.findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");
    if (!post.poll || !post.poll.options) return res.status(400).send("This post has no poll");
    if (optionIndex < 0 || optionIndex >= post.poll.options.length) {
      return res.status(400).send("Invalid option index");
    }

    const updatedOptions = post.poll.options.map((opt, idx) => {
      const currentVotes = (opt.votes || []).filter((id) => id.toString() !== userId);
      if (idx === optionIndex) currentVotes.push(userId);
      return { ...opt, votes: currentVotes };
    });

    await postCollec.updateOne(
      { _id: postId },
      { $set: { "poll.options": updatedOptions } }
    );

    res.send({ options: updatedOptions });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/follow/:targetUserId", auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const followCollec = getFollowCollec();
    const notifCollec = getNotifCollec();

    if (!ObjectId.isValid(req.params.targetUserId)) {
      return res.status(400).send("Invalid target user ID");
    }

    if (req.user.id === req.params.targetUserId) {
      return res.status(400).send("You cannot follow yourself");
    }

    const currentUserId = new ObjectId(req.user.id);
    const targetUserId = new ObjectId(req.params.targetUserId);

    const targetUser = await userCollec.findOne({ _id: targetUserId });
    if (!targetUser) return res.status(404).send("Target user not found");

    const existingFollow = await followCollec.findOne({
      followerId: currentUserId,
      followingId: targetUserId,
    });

    if (existingFollow) {
      if (existingFollow.status === "accepted") {
        return res.status(400).send("Already following this user");
      }
      if (existingFollow.status === "pending") {
        return res.status(400).send("Follow request already pending");
      }
    }

    const newFollow = {
      followerId: currentUserId,
      followingId: targetUserId,
      status: "pending",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await followCollec.insertOne(newFollow);

    const currentUser = await userCollec.findOne({ _id: currentUserId });

    const newNotif = {
      recipientId: targetUserId,
      senderId: currentUserId,
      senderName: currentUser?.fullname || "Campus User",
      senderPhoto: currentUser?.profilePhoto || "",
      type: "follow_request",
      status: "pending",
      createdAt: new Date(),
    };
    await notifCollec.insertOne(newNotif);

    res.send({ message: "Follow request sent", status: "requested" });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/follow/accept/:targetUserId", auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const followCollec = getFollowCollec();
    const notifCollec = getNotifCollec();

    if (!ObjectId.isValid(req.params.targetUserId)) {
      return res.status(400).send("Invalid user ID");
    }

    const currentUserId = new ObjectId(req.user.id);
    const requesterId = new ObjectId(req.params.targetUserId);

    const pendingFollow = await followCollec.findOne({
      followerId: requesterId,
      followingId: currentUserId,
      status: "pending",
    });

    if (!pendingFollow) {
      return res.status(400).send("No pending follow request found from this user");
    }

    await followCollec.updateOne(
      { _id: pendingFollow._id },
      { $set: { status: "accepted", updatedAt: new Date() } }
    );

    await syncUserFollowCounts(requesterId);
    await syncUserFollowCounts(currentUserId);

    await notifCollec.updateMany(
      { recipientId: currentUserId, senderId: requesterId, type: "follow_request" },
      { $set: { status: "accepted" } }
    );

    const currentUser = await userCollec.findOne({ _id: currentUserId });
    await notifCollec.insertOne({
      recipientId: requesterId,
      senderId: currentUserId,
      senderName: currentUser?.fullname || "Campus User",
      senderPhoto: currentUser?.profilePhoto || "",
      type: "follow_accept",
      status: "unread",
      createdAt: new Date(),
    });

    res.send({ message: "Follow request accepted", status: "accepted" });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post(["/follow/back/:targetUserId", "/follow-back/:targetUserId"], auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const followCollec = getFollowCollec();
    const notifCollec = getNotifCollec();

    if (!ObjectId.isValid(req.params.targetUserId)) {
      return res.status(400).send("Invalid target user ID");
    }

    if (req.user.id === req.params.targetUserId) {
      return res.status(400).send("You cannot follow yourself");
    }

    const currentUserId = new ObjectId(req.user.id);
    const targetUserId = new ObjectId(req.params.targetUserId);

    const targetUser = await userCollec.findOne({ _id: targetUserId });
    if (!targetUser) return res.status(404).send("Target user not found");

    const existingFollow = await followCollec.findOne({
      followerId: currentUserId,
      followingId: targetUserId,
    });

    if (existingFollow && existingFollow.status === "accepted") {
      return res.send({ message: "Already following", status: "following" });
    }

    if (existingFollow) {
      await followCollec.updateOne(
        { _id: existingFollow._id },
        { $set: { status: "accepted", updatedAt: new Date() } }
      );
    } else {
      await followCollec.insertOne({
        followerId: currentUserId,
        followingId: targetUserId,
        status: "accepted",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    await syncUserFollowCounts(currentUserId);
    await syncUserFollowCounts(targetUserId);

    const currentUser = await userCollec.findOne({ _id: currentUserId });
    await notifCollec.insertOne({
      recipientId: targetUserId,
      senderId: currentUserId,
      senderName: currentUser?.fullname || "Campus User",
      senderPhoto: currentUser?.profilePhoto || "",
      type: "follow_back",
      status: "unread",
      createdAt: new Date(),
    });

    res.send({ message: "Followed back successfully", status: "following" });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/follow/reject/:targetUserId", auth, async (req, res) => {
  try {
    const followCollec = getFollowCollec();
    const notifCollec = getNotifCollec();

    if (!ObjectId.isValid(req.params.targetUserId)) {
      return res.status(400).send("Invalid user ID");
    }

    const currentUserId = new ObjectId(req.user.id);
    const requesterId = new ObjectId(req.params.targetUserId);

    const pendingFollow = await followCollec.findOne({
      followerId: requesterId,
      followingId: currentUserId,
      status: "pending",
    });

    if (!pendingFollow) {
      return res.status(400).send("No pending follow request found from this user");
    }

    await followCollec.deleteOne({ _id: pendingFollow._id });

    await notifCollec.updateMany(
      { recipientId: currentUserId, senderId: requesterId, type: "follow_request" },
      { $set: { status: "rejected" } }
    );

    res.send({ message: "Follow request rejected", status: "none" });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.delete(["/unfollow/:targetUserId", "/follow/:targetUserId"], auth, async (req, res) => {
  try {
    const followCollec = getFollowCollec();
    const notifCollec = getNotifCollec();

    if (!ObjectId.isValid(req.params.targetUserId)) {
      return res.status(400).send("Invalid target user ID");
    }

    const currentUserId = new ObjectId(req.user.id);
    const targetUserId = new ObjectId(req.params.targetUserId);

    await followCollec.deleteOne({
      followerId: { $in: [currentUserId, req.user.id] },
      followingId: { $in: [targetUserId, req.params.targetUserId] },
    });

    await notifCollec.deleteMany({
      recipientId: { $in: [targetUserId, req.params.targetUserId] },
      senderId: { $in: [currentUserId, req.user.id] },
      type: "follow_request",
      status: "pending",
    });

    await syncUserFollowCounts(currentUserId);
    await syncUserFollowCounts(targetUserId);

    res.send({ message: "Unfollowed successfully", status: "none" });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/users/:userId/followers", auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const followCollec = getFollowCollec();

    if (!ObjectId.isValid(req.params.userId)) {
      return res.status(400).send("Invalid user ID");
    }

    const targetId = new ObjectId(req.params.userId);
    const follows = await followCollec.find({ followingId: targetId, status: "accepted" }).toArray();
    const followerIds = follows.map((f) => f.followerId);

    const followers = await userCollec
      .find({ _id: { $in: followerIds } }, { projection: { password: 0 } })
      .toArray();

    res.send(followers);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/users/:userId/following", auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const followCollec = getFollowCollec();

    if (!ObjectId.isValid(req.params.userId)) {
      return res.status(400).send("Invalid user ID");
    }

    const targetId = new ObjectId(req.params.userId);
    const follows = await followCollec.find({ followerId: targetId, status: "accepted" }).toArray();
    const followingIds = follows.map((f) => f.followingId);

    const following = await userCollec
      .find({ _id: { $in: followingIds } }, { projection: { password: 0 } })
      .toArray();

    res.send(following);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/users/:userId/posts", auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();

    if (!ObjectId.isValid(req.params.userId)) {
      return res.status(400).send("Invalid user ID");
    }

    const targetId = new ObjectId(req.params.userId);
    const author = await getUserCollec().findOne({ _id: targetId }, { projection: { isPrivate: 1 } });
    if (!author) return res.status(404).send("User not found");
    if (!(await canViewUserPosts(req.user.id, { ...author, _id: targetId }))) return res.status(403).send("This account is private. Follow the account to see its posts.");
    const posts = await postCollec
      .find({ authorId: targetId, archived: { $ne: true } })
      .sort({ createdAt: -1 })
      .toArray();

    res.send(posts);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/notifications", auth, async (req, res) => {
  try {
    const notifCollec = getNotifCollec();
    const currentUserId = new ObjectId(req.user.id);

    const notifications = await notifCollec
      .find({ recipientId: currentUserId })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();

    res.send(notifications);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/notifications/:id/read", auth, async (req, res) => {
  try {
    const notifCollec = getNotifCollec();
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid notification ID");
    }

    const notifId = new ObjectId(req.params.id);
    const currentUserId = new ObjectId(req.user.id);

    await notifCollec.updateOne(
      { _id: notifId, recipientId: currentUserId },
      { $set: { status: "read" } }
    );

    res.send("Notification marked as read");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/notifications/read-all", auth, async (req, res) => {
  try {
    const notifCollec = getNotifCollec();
    const currentUserId = new ObjectId(req.user.id);

    await notifCollec.updateMany(
      { recipientId: currentUserId, status: "unread" },
      { $set: { status: "read" } }
    );

    res.send("All notifications marked as read");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/admin/warn/:id", auth, requireFacultyOrAdmin, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const notifCollec = getNotifCollec();
    const targetId = new ObjectId(req.params.id);

    const reason = req.body.reason?.trim();
    if (!reason) return res.status(400).send("A reason is required to send a warning");

    const target = await userCollec.findOne({ _id: targetId });
    if (!target) return res.status(404).send("User not found");

    if (req.user.role === "Faculty" && target.role !== "Student") {
      return res.status(403).send("Faculty can only warn student accounts");
    }

    const senderUser = await userCollec.findOne({ _id: new ObjectId(req.user.id) });

    await notifCollec.insertOne({
      recipientId: targetId,
      senderId: new ObjectId(req.user.id),
      senderName: senderUser?.fullname || "Admin",
      senderPhoto: senderUser?.profilePhoto || "",
      type: "warning",
      warningText: reason,
      status: "unread",
      createdAt: new Date(),
    });

    await userCollec.updateOne(
      { _id: targetId },
      { $inc: { warningCount: 1 } }
    );

    res.send({ message: "Warning sent successfully" });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.use("/explore/digest", auth, digestRouter);

app.patch("/post/:id/flag", auth, requireFacultyOrAdmin, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const userCollec = getUserCollec();
    const notifCollec = getNotifCollec();
    const postId = new ObjectId(req.params.id);

    const reason = req.body.reason?.trim();
    if (!reason) return res.status(400).send("A reason is required to flag a post");

    const post = await postCollec.findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");

    const flaggerUser = await userCollec.findOne({ _id: new ObjectId(req.user.id) });

    await postCollec.updateOne(
      { _id: postId },
      {
        $set: {
          flagged: true,
          flagReason: reason,
          flaggedBy: new ObjectId(req.user.id),
          flaggedByName: flaggerUser?.fullname || "Faculty",
          flaggedAt: new Date(),
        },
      }
    );
    try { invalidateLiveDigest(); } catch (e) { console.error("[CampusPulse] Invalidation error:", e); }

    if (post.authorId) {
      await notifCollec.insertOne({
        recipientId: post.authorId,
        senderId: new ObjectId(req.user.id),
        senderName: flaggerUser?.fullname || "Faculty",
        type: "post_flagged",
        postId: postId,
        flagReason: reason,
        status: "unread",
        createdAt: new Date(),
      });
    }

    res.send({ message: "Post flagged successfully" });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/post/:postId/comment/:commentId/flag", auth, requireFacultyOrAdmin, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const userCollec = getUserCollec();
    const notifCollec = getNotifCollec();
    const postId = new ObjectId(req.params.postId);
    const commentId = new ObjectId(req.params.commentId);

    const reason = req.body.reason?.trim();
    if (!reason) return res.status(400).send("A reason is required to flag a comment");

    const post = await postCollec.findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");

    const comment = (post.comments || []).find((c) => c._id?.toString() === req.params.commentId);
    if (!comment) return res.status(404).send("Comment not found");

    const flaggerUser = await userCollec.findOne({ _id: new ObjectId(req.user.id) });

    await postCollec.updateOne(
      { _id: postId, "comments._id": commentId },
      {
        $set: {
          "comments.$.flagged": true,
          "comments.$.flagReason": reason,
          "comments.$.flaggedBy": new ObjectId(req.user.id),
        },
      }
    );
    try { invalidateLiveDigest(); } catch (e) { console.error("[CampusPulse] Invalidation error:", e); }

    if (comment.authorId) {
      await notifCollec.insertOne({
        recipientId: comment.authorId,
        senderId: new ObjectId(req.user.id),
        senderName: flaggerUser?.fullname || "Faculty",
        type: "comment_flagged",
        postId: postId,
        flagReason: reason,
        status: "unread",
        createdAt: new Date(),
      });
    }

    res.send({ message: "Comment flagged successfully" });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/faculty/posts", auth, requireFacultyOrAdmin, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const posts = await postCollec
      .find({ authorRole: "Student" })
      .sort({ createdAt: -1 })
      .toArray();

    posts.sort((a, b) => (b.flagged ? 1 : 0) - (a.flagged ? 1 : 0));

    res.send(await filterPostsForViewer(posts, req.user.id));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/campus-chat/history", auth, async (req, res) => {
  try {
    const campusChatCollec = getCampusChatCollec();
    const messages = await campusChatCollec
      .find({ senderRole: req.user.role || "Student" })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    res.send(messages.reverse());
  } catch (err) {
    res.status(500).send(err.message);
  }
});

connectDB()
  .then(() => {
    server.listen(3000, () => {
      console.log("Server running on 3000");
      startDigestScheduler(digestDataAccess);
    });
  })
  .catch((err) => {
    console.error("Failed to connect to MongoDB:", err.message);
    process.exit(1);
  });
