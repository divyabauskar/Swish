require("dotenv").config();

let express = require("express");
let cors = require("cors");
let cookieParser = require("cookie-parser");
let bcrypt = require("bcryptjs");
let jwt = require("jsonwebtoken");
let crypto = require("crypto");
let nodemailer = require("nodemailer");
let multer = require("multer");
let { ObjectId } = require("mongodb");
let {
  connectDB,
  pingDB,
  getUserCollec,
  getPostCollec,
  getFollowCollec,
  getNotifCollec,
  getCampusChatCollec,
  getCampusGroupCollec,
  getCampusGroupMessageCollec,
  getConfessionCollec,
  getReportCollec,
  getUserReportCollec,
  getStoryCollec,
  getStoryViewCollec,
  getStoryLikeCollec,
  getStoryCommentCollec,
  getPollVoteCollec,
  getCalendarEventCollec,
  getDb,
} = require("./config/db");
const http = require("http");
const { Server } = require("socket.io");
const digestRouter = require("./routes/digest");
const { invalidateLiveDigest } = require("./services/digest/revalidation");
const { startDigestScheduler } = require("./services/digest/scheduler");
const digestDataAccess = require("./services/digest/dataAccess");
const { createDiskStoryStorage } = require("./services/storyStorage");
const { createGridFsStoryStorage } = require("./services/storyStorageGridFs");
const { startStoryCleanupScheduler } = require("./services/storyService");
const { createStoriesRouter } = require("./routes/stories");
const {
  normalizeCollectionName,
  hasDuplicateCollectionName,
  buildSavedCollectionsPayload,
} = require("./services/savedCollections");
const {
  parseAndValidatePoll,
  parseAndValidateEventDetails,
  isPollClosed,
  ensureWinningCalendarEventForPoll,
  serializePollPost,
  castPollVote,
  closePollManually,
  cleanupExpiredDeadlinePolls,
  startExpiredPollCleanupScheduler,
  updateCalendarEventByOwner,
  notifyAllUsersOfNewEvent,
} = require("./services/eventCalendarService");
const { togglePostLike } = require("./services/postLike");

let app = express();
let SECRET = process.env.JWT_SECRET;
const FRONTEND_ORIGINS = (process.env.FRONTEND_ORIGIN || "http://localhost:5173").split(",").map((origin) => origin.trim()).filter(Boolean);
if (!SECRET || SECRET.length < 32) throw new Error("JWT_SECRET must be configured with at least 32 characters");

function campusDomains() {
  return (process.env.CAMPUS_EMAIL_DOMAINS || "").split(",").map((domain) => domain.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
}

function isCampusEmail(email) {
  const domain = email.split("@").pop();
  return campusDomains().includes(domain);
}

function smtpTransport() {
  const { SMTP_HOST, SMTP_USER, SMTP_PASS } = process.env;
  const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !process.env.SMTP_FROM) return null;
  return nodemailer.createTransport({ host: SMTP_HOST, port: SMTP_PORT, secure: process.env.SMTP_SECURE === "true", auth: { user: SMTP_USER, pass: SMTP_PASS } });
}

function hashVerificationCode(code) {
  if (!SECRET) throw new Error("JWT_SECRET is not configured");
  return crypto.createHmac("sha256", SECRET).update(code).digest("hex");
}

async function emailVerificationCode(email, code) {
  const transport = smtpTransport();
  if (!transport) throw new Error("Email verification is not configured");
  await transport.sendMail({
    from: process.env.SMTP_FROM,
    to: email,
    subject: "Verify your Swish campus account",
    text: `Your Swish verification code is ${code}. It expires in 10 minutes. If you did not request this, ignore this email.`,
  });
}

app.disable("x-powered-by");
const trustedProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS || "0", 10);
if (Number.isInteger(trustedProxyHops) && trustedProxyHops > 0) app.set("trust proxy", trustedProxyHops);
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ limit: "100kb", extended: true }));
app.use(cookieParser());
app.use(cors({ origin: FRONTEND_ORIGINS, credentials: true, exposedHeaders: ["X-Has-More"] }));
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (process.env.NODE_ENV === "production" && ["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    const origin = req.get("origin");
    if (!origin || !FRONTEND_ORIGINS.includes(origin)) return res.status(403).send("Request origin is not allowed.");
  }
  next();
});

app.get("/health", async (_req, res) => {
  try {
    await pingDB();
    res.json({ status: "ok", database: "connected" });
  } catch {
    res.status(503).json({ status: "unavailable", database: "disconnected" });
  }
});

const server = http.createServer(app);
const io = new Server(server, {
  // Chat attachments travel as Base64 data URLs, which are about 33% larger
  // than the selected file. Allow the full 1.5 MB attachment plus protocol overhead.
  maxHttpBufferSize: 3 * 1024 * 1024,
  cors: {
    origin: FRONTEND_ORIGINS,
    credentials: true,
  },
});

const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const createImageUpload = (maxBytes, maxFiles) => multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxBytes, files: maxFiles },
  fileFilter: (_req, file, callback) => callback(allowedImageTypes.has(file.mimetype) ? null : Object.assign(new Error("Only JPEG, PNG, GIF, and WebP images are accepted."), { status: 400 }), allowedImageTypes.has(file.mimetype)),
});
const postImageUpload = createImageUpload(2 * 1024 * 1024, 10);
const profileImageUpload = createImageUpload(1024 * 1024, 1);

// Socket.IO JWT cookie authentication
io.use((socket, next) => {
  try {
    const origin = socket.handshake.headers.origin;
    if (process.env.NODE_ENV === "production" && (!origin || !FRONTEND_ORIGINS.includes(origin))) {
      return next(new Error("Origin is not allowed"));
    }
    const cookieHeader = socket.handshake.headers.cookie || "";
    const tokenCookie = cookieHeader
      .split("; ")
      .find((row) => row.startsWith("token="));
    const token = tokenCookie ? tokenCookie.split("=")[1] : null;

    if (!token) return next(new Error("Authentication error"));

    jwt.verify(token, SECRET, async (err, decoded) => {
      if (err || !ObjectId.isValid(decoded?.id)) return next(new Error("Authentication error"));
      try {
        const user = await getUserCollec().findOne({ _id: new ObjectId(decoded.id) }, { projection: { role: 1, accountStatus: 1, emailVerified: 1 } });
        if (!user || user.emailVerified !== true || user.accountStatus === "suspended" || user.accountStatus === "pending") return next(new Error("Account is not allowed to connect"));
        socket.user = { id: decoded.id, role: user.role };
        socket.data.user = socket.user;
        next();
      } catch {
        next(new Error("Authentication error"));
      }
    });
  } catch (err) {
    next(new Error("Authentication error"));
  }
});

// Socket.IO Campus Connect events
io.on("connection", (socket) => {
  const chatRoom = `campus-${socket.user.role || "Student"}`;
  socket.join(chatRoom);
  socket.on("campus_message", async (data = {}, acknowledge = () => { }) => {
    try {
      const text = data?.text?.trim() || "";
      const image = data?.image || null;
      if (!text && !image) return acknowledge({ ok: false, message: "Write a message or attach an image first." });
      if (image) {
        const imageError = campusChatImageError(image);
        if (imageError) return acknowledge({ ok: false, message: imageError });
      }

      const userCollec = getUserCollec();
      const campusChatCollec = getCampusChatCollec();

      const senderUser = await userCollec.findOne({ _id: new ObjectId(socket.user.id) });
      if (!senderUser) return acknowledge({ ok: false, message: "Your account could not be verified. Please sign in again." });
      if (senderUser.accountStatus === "suspended") {
        return acknowledge({ ok: false, message: "Your account is suspended and cannot send messages." });
      }

      const mentions = await resolveCampusMentions(data?.mentions, {
        senderId: socket.user.id,
        role: senderUser.role || socket.user.role,
      });

      const newMessage = {
        senderId: new ObjectId(socket.user.id),
        senderName: senderUser.fullname || "Campus User",
        senderPhoto: senderUser.profilePhoto || "",
        senderRole: senderUser.role || "Student",
        text,
        image,
        mentions,
        reactions: {},
        createdAt: new Date(),
      };

      const result = await campusChatCollec.insertOne(newMessage);
      await emitToRoomExcludingBlocked(chatRoom, socket.user.id, "campus_message", {
        ...newMessage,
        _id: result.insertedId,
      });
      acknowledge({ ok: true });
      await notifyCampusMentions(mentions, socket.user.id, senderUser, { kind: "lounge", name: `${senderUser.role || "Campus"} Campus Lounge` }, text);
    } catch (err) {
      console.error("CampusConnect message error:", err);
      acknowledge({ ok: false, message: "The message couldn’t be saved. Please try again." });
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
        await emitToRoomExcludingBlocked(chatRoom, socket.user.id, "campus_message_updated", {
          messageId,
          text: trimmed,
          editedAt,
        });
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
        await emitToRoomExcludingBlocked(chatRoom, socket.user.id, "campus_message_removed", {
          messageId,
        });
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

      const reactorBlockedSet = await getBlockedEitherWay(socket.user.id);
      if (msg.senderId && reactorBlockedSet.has(String(msg.senderId))) return;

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

      const authorBlockedSet = msg.senderId ? await getBlockedEitherWay(msg.senderId) : new Set();
      const combinedBlocked = new Set([...reactorBlockedSet, ...authorBlockedSet]);
      await emitToRoomExcludingBlocked(
        chatRoom,
        socket.user.id,
        "campus_message_reactions",
        { messageId, reactions },
        combinedBlocked
      );
    } catch (err) {
      console.error("CampusConnect react error:", err);
    }
  });

  socket.on("campus_group_join", async ({ groupId }, acknowledge = () => { }) => {
    try {
      if (!ObjectId.isValid(groupId)) return acknowledge({ ok: false, message: "Invalid group." });
      const group = await getCampusGroupCollec().findOne({ _id: new ObjectId(groupId), "members.userId": socket.user.id });
      if (!group) return acknowledge({ ok: false, message: "You are not a member of this group." });
      socket.join(`campus-group-${groupId}`);
      acknowledge({ ok: true });
    } catch {
      acknowledge({ ok: false, message: "Could not open this group." });
    }
  });

  socket.on("campus_group_leave_room", ({ groupId } = {}) => {
    if (ObjectId.isValid(groupId)) socket.leave(`campus-group-${groupId}`);
  });

  socket.on("campus_group_message", async (data = {}, acknowledge = () => { }) => {
    try {
      const { groupId } = data;
      if (!ObjectId.isValid(groupId)) return acknowledge({ ok: false, message: "This group chat is no longer available. Refresh and try again." });
      const group = await getCampusGroupCollec().findOne({ _id: new ObjectId(groupId), "members.userId": socket.user.id });
      if (!group) return acknowledge({ ok: false, message: "You’re no longer a member of this group." });
      const text = typeof data.text === "string" ? data.text.trim().slice(0, 2000) : "";
      const image = data.image || null;
      if (!text && !image) return acknowledge({ ok: false, message: "Write a message or attach an image first." });
      if (image) {
        const imageError = campusChatImageError(image);
        if (imageError) return acknowledge({ ok: false, message: imageError });
      }
      const user = await getUserCollec().findOne({ _id: new ObjectId(socket.user.id) }, { projection: { fullname: 1, profilePhoto: 1, role: 1, accountStatus: 1 } });
      if (!user) return acknowledge({ ok: false, message: "Your account could not be verified. Please sign in again." });
      if (user.accountStatus === "suspended") return acknowledge({ ok: false, message: "Your account is suspended and cannot send messages." });
      const mentions = await resolveCampusMentions(data.mentions, {
        senderId: socket.user.id,
        memberIds: group.members.map((member) => String(member.userId)),
      });
      const message = {
        groupId,
        senderId: socket.user.id,
        senderName: user.fullname || "Campus user",
        senderPhoto: user.profilePhoto || "",
        senderRole: user.role || socket.user.role,
        text,
        image,
        mentions,
        reactions: {},
        createdAt: new Date(),
      };
      await getCampusGroupCollec().updateOne({ _id: new ObjectId(groupId) }, { $set: { updatedAt: message.createdAt } });
      const result = await getCampusGroupMessageCollec().insertOne(message);
      io.to(`campus-group-${groupId}`).emit("campus_group_message", { ...message, _id: result.insertedId.toString() });
      acknowledge({ ok: true });
      await notifyCampusMentions(mentions, socket.user.id, user, { kind: "group", id: groupId, name: group.name }, text);
    } catch (err) {
      console.error("Campus group message error:", err);
      acknowledge({ ok: false, message: "The message couldn’t be saved. Please try again." });
    }
  });

  socket.on("campus_group_message_edit", async ({ groupId, messageId, text } = {}) => {
    try {
      const trimmed = typeof text === "string" ? text.trim().slice(0, 2000) : "";
      if (!ObjectId.isValid(groupId) || !ObjectId.isValid(messageId) || !trimmed) return;
      const isMember = await getCampusGroupCollec().findOne({ _id: new ObjectId(groupId), "members.userId": socket.user.id }, { projection: { _id: 1 } });
      if (!isMember) return;
      const editedAt = new Date();
      const result = await getCampusGroupMessageCollec().updateOne(
        { _id: new ObjectId(messageId), groupId, senderId: socket.user.id, unsent: { $ne: true } },
        { $set: { text: trimmed, editedAt } }
      );
      if (result.modifiedCount) io.to(`campus-group-${groupId}`).emit("campus_group_message_updated", { groupId, messageId, text: trimmed, editedAt });
    } catch (err) { console.error("Campus group edit error:", err); }
  });

  socket.on("campus_group_message_unsend", async ({ groupId, messageId } = {}) => {
    try {
      if (!ObjectId.isValid(groupId) || !ObjectId.isValid(messageId)) return;
      const isMember = await getCampusGroupCollec().findOne({ _id: new ObjectId(groupId), "members.userId": socket.user.id }, { projection: { _id: 1 } });
      if (!isMember) return;
      const result = await getCampusGroupMessageCollec().updateOne(
        { _id: new ObjectId(messageId), groupId, senderId: socket.user.id },
        { $set: { text: "", image: null, unsent: true } }
      );
      if (result.modifiedCount) io.to(`campus-group-${groupId}`).emit("campus_group_message_removed", { groupId, messageId });
    } catch (err) { console.error("Campus group unsend error:", err); }
  });

  socket.on("campus_group_message_react", async ({ groupId, messageId, emoji } = {}) => {
    try {
      const allowed = ["👍", "❤️", "😂", "😮", "😢", "🎉"];
      if (!ObjectId.isValid(groupId) || !ObjectId.isValid(messageId) || !allowed.includes(emoji)) return;
      const group = await getCampusGroupCollec().findOne({ _id: new ObjectId(groupId), "members.userId": socket.user.id }, { projection: { _id: 1 } });
      if (!group) return;
      const messages = getCampusGroupMessageCollec();
      const message = await messages.findOne({ _id: new ObjectId(messageId), groupId, unsent: { $ne: true } });
      if (!message) return;
      const reactors = message.reactions || {};
      const current = reactors[emoji] || [];
      reactors[emoji] = current.includes(socket.user.id) ? current.filter((id) => id !== socket.user.id) : [...current, socket.user.id];
      if (!reactors[emoji].length) delete reactors[emoji];
      await messages.updateOne({ _id: message._id }, { $set: { reactions: reactors } });
      io.to(`campus-group-${groupId}`).emit("campus_group_message_reactions", { groupId, messageId, reactions: reactors });
    } catch (err) { console.error("Campus group reaction error:", err); }
  });
});

function getAuthCookieOptions() {
  const isProduction = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    path: "/",
  };
}

async function auth(req, res, next) {
  const token = req.cookies.token;
  if (!token) return res.status(401).send("Not logged in");

  let decoded;
  try {
    decoded = jwt.verify(token, SECRET);
  } catch (err) {
    res.clearCookie("token", getAuthCookieOptions());
    return res.status(401).send("Invalid or expired session. Please log in again.");
  }

  if (!ObjectId.isValid(decoded?.id)) {
    res.clearCookie("token", getAuthCookieOptions());
    return res.status(401).send("Invalid session token. Please log in again.");
  }

  try {
    const user = await getUserCollec().findOne(
      { _id: new ObjectId(decoded.id) },
      { projection: { role: 1, accountStatus: 1, emailVerified: 1 } }
    );
    if (!user) {
      res.clearCookie("token", getAuthCookieOptions());
      return res.status(401).send("Account not found. Please log in again.");
    }
    if (user.emailVerified !== true) return res.status(403).send("Verify your campus email before using Swish.");
    if (user.accountStatus === "suspended") return res.status(403).send("Your account has been suspended");
    if (user.accountStatus === "pending") return res.status(403).send("Your account is pending approval");
    req.user = { ...decoded, role: user.role };
    next();
  } catch (err) {
    console.error("Auth lookup error:", err);
    return res.status(503).send("Unable to verify session right now. Please try again.");
  }
}

function createIpRateLimit({ windowMs, max }) {
  const attempts = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    let entry = attempts.get(ip);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      attempts.set(ip, entry);
    }
    if (entry.count >= max) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return res.status(429).send("Too many attempts. Please wait a bit and try again.");
    }
    entry.count += 1;
    if (attempts.size > 5000) {
      for (const [key, value] of attempts) if (value.resetAt <= now) attempts.delete(key);
    }
    next();
  };
}

const limitRegistration = createIpRateLimit({ windowMs: 60 * 60 * 1000, max: 10 });
const limitVerification = createIpRateLimit({ windowMs: 15 * 60 * 1000, max: 12 });
const limitResendCode = createIpRateLimit({ windowMs: 15 * 60 * 1000, max: 4 });
const limitLogin = createIpRateLimit({ windowMs: 15 * 60 * 1000, max: 12 });

function campusGroupRoom(groupId) { return `campus-group-${groupId}`; }

function campusGroupMember(group, userId) {
  return group?.members?.find((member) => String(member.userId) === String(userId));
}

async function campusGroupView(group, options = {}) {
  return (await campusGroupViews([group], options))[0];
}

async function campusGroupViews(groups, { includeMemberPhotos = true, includeLastMessage = false } = {}) {
  const memberIds = [...new Set(groups.flatMap((group) => (group.members || []).map((member) => String(member.userId))).filter(ObjectId.isValid))].map((id) => new ObjectId(id));
  const userProjection = includeMemberPhotos
    ? { fullname: 1, profilePhoto: 1, role: 1, department: 1, year: 1 }
    : { fullname: 1, role: 1, department: 1, year: 1 };
  const people = memberIds.length
    ? await getUserCollec().find({ _id: { $in: memberIds } }, { projection: userProjection }).toArray()
    : [];
  const peopleById = new Map(people.map((person) => [person._id.toString(), person]));

  let lastMessageByGroupId = new Map();
  if (includeLastMessage && groups.length > 0) {
    const messageCollec = getCampusGroupMessageCollec();
    const previews = await Promise.all(
      groups.map(async (group) => {
        const gid = group._id.toString();
        const rows = await messageCollec
          .aggregate([
            { $match: { groupId: gid, unsent: { $ne: true } } },
            { $sort: { createdAt: -1 } },
            { $limit: 1 },
            {
              $project: {
                _id: 0,
                senderName: 1,
                text: 1,
                hasImage: { $cond: [{ $and: [{ $ne: ["$image", null] }, { $ne: ["$image", ""] }] }, true, false] },
                createdAt: 1,
              },
            },
          ])
          .toArray();
        const latest = rows[0];
        return [
          gid,
          latest
            ? {
                senderName: latest.senderName || "Member",
                text: typeof latest.text === "string" ? latest.text.slice(0, 140) : "",
                hasImage: Boolean(latest.hasImage),
                createdAt: latest.createdAt,
              }
            : null,
        ];
      })
    );
    lastMessageByGroupId = new Map(previews);
  }

  return groups.map((group) => {
    const id = group._id.toString();
    const view = {
      _id: id,
      name: group.name,
      createdBy: group.createdBy,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
      members: (group.members || []).map((member) => {
        const person = peopleById.get(String(member.userId));
        return person ? {
          userId: person._id.toString(),
          fullname: person.fullname || "Campus user",
          profilePhoto: includeMemberPhotos ? (person.profilePhoto || "") : "",
          role: person.role || "Student",
          department: person.department || "",
          year: person.year || "",
          groupRole: member.groupRole,
          joinedAt: member.joinedAt,
        } : null;
      }).filter(Boolean),
    };
    if (includeLastMessage) {
      view.lastMessage = lastMessageByGroupId.get(id) || null;
    }
    return view;
  });
}

async function emitCampusGroupChanged(groupId) {
  const group = await getCampusGroupCollec().findOne({ _id: new ObjectId(groupId) });
  if (!group) return;
  const memberIds = new Set(group.members.map((member) => String(member.userId)));
  const sockets = await io.fetchSockets();
  for (const memberSocket of sockets) {
    if (memberIds.has(String(memberSocket.data?.user?.id))) memberSocket.emit("campus_group_changed", { groupId });
  }
}

async function evictCampusGroupMember(groupId, userId) {
  const room = campusGroupRoom(groupId);
  const sockets = await io.in(room).fetchSockets();
  for (const memberSocket of sockets) {
    if (String(memberSocket.data?.user?.id) === String(userId)) {
      memberSocket.emit("campus_group_removed", { groupId });
      memberSocket.leave(room);
    }
  }
}

app.get("/campus-groups", auth, async (req, res) => {
  try {
    const summary = req.query.summary === "1";
    const groups = await getCampusGroupCollec()
      .find({ "members.userId": req.user.id })
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(100)
      .toArray();
    res.send(await campusGroupViews(groups, {
      includeMemberPhotos: !summary,
      includeLastMessage: summary,
    }));
  } catch (err) { res.status(500).send("Could not load your groups."); }
});

app.get("/campus-groups/:groupId", auth, async (req, res) => {
  try {
    const { groupId } = req.params;
    if (!ObjectId.isValid(groupId)) return res.status(400).send("Invalid group.");
    const group = await getCampusGroupCollec().findOne({
      _id: new ObjectId(groupId),
      "members.userId": req.user.id,
    });
    if (!group) return res.status(403).send("Only group members can view this group.");
    res.send(await campusGroupView(group));
  } catch (err) { res.status(500).send("Could not load group details."); }
});

app.get("/campus-groups/people", auth, async (req, res) => {
  try {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (query.length < 2) return res.send([]);
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");
    const blocked = await getBlockedEitherWay(req.user.id);
    const blockedIds = [...blocked].filter(ObjectId.isValid).map((id) => new ObjectId(id));
    const people = await getUserCollec().find({
      _id: { $nin: [new ObjectId(req.user.id), ...blockedIds] },
      emailVerified: true,
      accountStatus: { $nin: ["suspended", "pending"] },
      role: { $in: ["Student", "Faculty", "Admin"] },
      $or: [{ fullname: regex }, { email: regex }],
    }, { projection: { fullname: 1, profilePhoto: 1, role: 1, department: 1, year: 1 } }).limit(20).toArray();
    res.send(people.map((person) => ({
      _id: person._id.toString(), fullname: person.fullname || "Campus user",
      profilePhoto: person.profilePhoto || "", role: person.role || "Student",
      department: person.department || "", year: person.year || "",
    })));
  } catch (err) { res.status(500).send("Could not search campus members."); }
});

app.get("/campus-chat/mentions", auth, async (req, res) => {
  try {
    const queryText = typeof req.query.q === "string" ? req.query.q.trim().replace(/^@/, "") : "";
    if (queryText.length > 50) return res.send([]);
    const escaped = queryText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const blocked = await getBlockedEitherWay(req.user.id);
    const excluded = [new ObjectId(req.user.id), ...[...blocked].filter(ObjectId.isValid).map((id) => new ObjectId(id))];
    const query = {
      _id: { $nin: excluded },
      emailVerified: true,
      accountStatus: { $nin: ["suspended", "pending"] },
    };
    if (queryText) query.fullname = new RegExp(escaped, "i");
    if (req.query.groupId) {
      if (!ObjectId.isValid(req.query.groupId)) return res.status(400).send("Invalid group.");
      const group = await getCampusGroupCollec().findOne({ _id: new ObjectId(req.query.groupId), "members.userId": req.user.id }, { projection: { members: 1 } });
      if (!group) return res.status(403).send("Only group members can mention people in this chat.");
      query._id.$in = group.members.map((member) => member.userId).filter((id) => id !== req.user.id && !blocked.has(String(id)) && ObjectId.isValid(id)).map((id) => new ObjectId(id));
      if (!query._id.$in.length) return res.send([]);
    } else {
      query.role = req.user.role;
    }
    const people = await getUserCollec().find(query, {
      projection: { fullname: 1, profilePhoto: 1, role: 1, department: 1 },
    }).limit(10).toArray();
    res.send(people.map((person) => ({
      _id: person._id.toString(), fullname: person.fullname || "Campus user",
      profilePhoto: person.profilePhoto || "", role: person.role || "Student", department: person.department || "",
    })));
  } catch (err) { res.status(500).send("Could not find chat mentions."); }
});

app.post("/campus-groups", auth, async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().replace(/\s+/g, " ") : "";
    const rawMemberIds = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
    const memberIds = [...new Set(rawMemberIds.map(String).filter((id) => ObjectId.isValid(id) && id !== req.user.id))];
    if (name.length < 2 || name.length > 60) return res.status(400).send("Group names must be 2 to 60 characters long.");
    if (!memberIds.length) return res.status(400).send("Choose at least one student or faculty member.");
    if (memberIds.length > 49) return res.status(400).send("A group can have up to 50 members, including its creator.");
    const eligible = await getUserCollec().find({
      _id: { $in: memberIds.map((id) => new ObjectId(id)) },
      emailVerified: true,
      accountStatus: { $nin: ["suspended", "pending"] },
      role: { $in: ["Student", "Faculty", "Admin"] },
    }, { projection: { _id: 1 } }).toArray();
    if (eligible.length !== memberIds.length) return res.status(400).send("One or more selected accounts are unavailable.");
    const now = new Date();
    const group = {
      name,
      createdBy: req.user.id,
      members: [
        { userId: req.user.id, groupRole: "admin", joinedAt: now },
        ...memberIds.map((userId) => ({ userId, groupRole: "member", joinedAt: now })),
      ],
      createdAt: now,
      updatedAt: now,
    };
    const result = await getCampusGroupCollec().insertOne(group);
    res.status(201).send(await campusGroupView({ ...group, _id: result.insertedId }));
  } catch (err) { res.status(500).send("Could not create this group."); }
});

app.get("/campus-groups/:groupId/messages", auth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.groupId)) return res.status(400).send("Invalid group.");
    const groupId = req.params.groupId;
    const group = await getCampusGroupCollec().findOne({ _id: new ObjectId(groupId), "members.userId": req.user.id }, { projection: { _id: 1 } });
    if (!group) return res.status(403).send("Only group members can view this chat.");
    const parsedLimit = Number.parseInt(req.query.limit, 10);
    const msgLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 100) : 60;
    const messageCollec = getCampusGroupMessageCollec();
    if (req.query.includeMedia === "0") {
      const messages = await messageCollec
        .aggregate([
          { $match: { groupId } },
          { $sort: { createdAt: -1 } },
          { $limit: msgLimit },
          {
            $addFields: {
              hasImage: {
                $cond: [
                  { $and: [{ $ne: ["$image", null] }, { $ne: ["$image", ""] }, { $ne: ["$unsent", true] }] },
                  true,
                  false,
                ],
              },
            },
          },
          { $project: { image: 0, senderPhoto: 0 } },
        ])
        .toArray();
      return res.send(messages.reverse().map((message) => ({ ...message, _id: message._id.toString() })));
    }
    const messages = await messageCollec
      .find({ groupId }, { projection: { senderPhoto: 0 } })
      .sort({ createdAt: -1 })
      .limit(msgLimit)
      .toArray();
    res.send(messages.reverse().map((message) => ({ ...message, _id: message._id.toString() })));
  } catch (err) { res.status(500).send("Could not load group messages."); }
});

app.get("/campus-groups/:groupId/media", auth, async (req, res) => {
  try {
    const { groupId } = req.params;
    if (!ObjectId.isValid(groupId)) return res.status(400).send("Invalid group.");
    const group = await getCampusGroupCollec().findOne({ _id: new ObjectId(groupId), "members.userId": req.user.id }, { projection: { _id: 1 } });
    if (!group) return res.status(403).send("Only group members can view this chat.");
    const rawIds = typeof req.query.ids === "string" ? req.query.ids.split(",") : [];
    const validIds = [...new Set(rawIds.map((id) => id.trim()).filter(ObjectId.isValid))].slice(0, 60).map((id) => new ObjectId(id));
    if (!validIds.length) return res.send({ imagesById: {} });
    const rows = await getCampusGroupMessageCollec()
      .find(
        { _id: { $in: validIds }, groupId, unsent: { $ne: true } },
        { projection: { _id: 1, image: 1 } }
      )
      .toArray();
    const imagesById = {};
    for (const row of rows) {
      if (row.image) imagesById[row._id.toString()] = row.image;
    }
    res.send({ imagesById });
  } catch (err) { res.status(500).send("Could not load group media."); }
});

app.post("/campus-groups/:groupId/members", auth, async (req, res) => {
  try {
    const { groupId } = req.params;
    if (!ObjectId.isValid(groupId)) return res.status(400).send("Invalid group.");
    const groupCollec = getCampusGroupCollec();
    const group = await groupCollec.findOne({ _id: new ObjectId(groupId) });
    if (!group) return res.status(404).send("Group not found.");
    if (campusGroupMember(group, req.user.id)?.groupRole !== "admin") return res.status(403).send("Only group admins can add members.");
    const memberIds = [...new Set((Array.isArray(req.body?.memberIds) ? req.body.memberIds : []).map(String).filter((id) => ObjectId.isValid(id)))];
    const newIds = memberIds.filter((id) => !campusGroupMember(group, id));
    if (!newIds.length) return res.status(400).send("Choose at least one person who is not already in this group.");
    if (group.members.length + newIds.length > 50) return res.status(400).send("A group can have up to 50 members.");
    const eligible = await getUserCollec().find({
      _id: { $in: newIds.map((id) => new ObjectId(id)) }, emailVerified: true,
      accountStatus: { $nin: ["suspended", "pending"] }, role: { $in: ["Student", "Faculty", "Admin"] },
    }, { projection: { _id: 1 } }).toArray();
    if (eligible.length !== newIds.length) return res.status(400).send("One or more selected accounts are unavailable.");
    await groupCollec.updateOne({ _id: group._id }, {
      $push: { members: { $each: newIds.map((userId) => ({ userId, groupRole: "member", joinedAt: new Date() })) } },
      $set: { updatedAt: new Date() },
    });
    await emitCampusGroupChanged(groupId);
    res.send(await campusGroupView(await groupCollec.findOne({ _id: group._id })));
  } catch (err) { res.status(500).send("Could not add those members."); }
});

app.patch("/campus-groups/:groupId/members/:userId", auth, async (req, res) => {
  try {
    const { groupId, userId } = req.params;
    const nextRole = req.body?.groupRole;
    if (!ObjectId.isValid(groupId) || !ObjectId.isValid(userId) || !["admin", "member"].includes(nextRole)) return res.status(400).send("Invalid member role update.");
    const groups = getCampusGroupCollec();
    const group = await groups.findOne({ _id: new ObjectId(groupId) });
    if (!group) return res.status(404).send("Group not found.");
    if (campusGroupMember(group, req.user.id)?.groupRole !== "admin") return res.status(403).send("Only group admins can change member roles.");
    const target = campusGroupMember(group, userId);
    if (!target) return res.status(404).send("That person is not in this group.");
    if (target.groupRole === "admin" && nextRole === "member" && group.members.filter((member) => member.groupRole === "admin").length === 1) return res.status(400).send("Promote another member before removing the last group admin.");
    await groups.updateOne({ _id: group._id, "members.userId": userId }, { $set: { "members.$.groupRole": nextRole, updatedAt: new Date() } });
    await emitCampusGroupChanged(groupId);
    res.send(await campusGroupView(await groups.findOne({ _id: group._id })));
  } catch (err) { res.status(500).send("Could not update this member."); }
});

app.delete("/campus-groups/:groupId/members/:userId", auth, async (req, res) => {
  try {
    const { groupId, userId } = req.params;
    if (!ObjectId.isValid(groupId) || !ObjectId.isValid(userId)) return res.status(400).send("Invalid group member.");
    if (userId === req.user.id) return res.status(400).send("Use Leave group to remove yourself.");
    const groups = getCampusGroupCollec();
    const group = await groups.findOne({ _id: new ObjectId(groupId) });
    if (!group) return res.status(404).send("Group not found.");
    if (campusGroupMember(group, req.user.id)?.groupRole !== "admin") return res.status(403).send("Only group admins can remove members.");
    const target = campusGroupMember(group, userId);
    if (!target) return res.status(404).send("That person is not in this group.");
    if (target.groupRole === "admin" && group.members.filter((member) => member.groupRole === "admin").length === 1) return res.status(400).send("Promote another member before removing the last group admin.");
    await groups.updateOne({ _id: group._id }, { $pull: { members: { userId } }, $set: { updatedAt: new Date() } });
    await evictCampusGroupMember(groupId, userId);
    await emitCampusGroupChanged(groupId);
    res.send(await campusGroupView(await groups.findOne({ _id: group._id })));
  } catch (err) { res.status(500).send("Could not remove this member."); }
});

app.delete("/campus-groups/:groupId/leave", auth, async (req, res) => {
  try {
    const { groupId } = req.params;
    if (!ObjectId.isValid(groupId)) return res.status(400).send("Invalid group.");
    const groups = getCampusGroupCollec();
    const group = await groups.findOne({ _id: new ObjectId(groupId) });
    if (!group || !campusGroupMember(group, req.user.id)) return res.status(404).send("Group not found.");
    const departingMember = campusGroupMember(group, req.user.id);
    const admins = group.members.filter((member) => member.groupRole === "admin");
    if (departingMember.groupRole === "admin" && admins.length === 1 && group.members.length > 1) return res.status(400).send("Promote another member to admin before leaving this group.");
    if (group.members.length === 1) {
      await groups.deleteOne({ _id: group._id });
      await getCampusGroupMessageCollec().deleteMany({ groupId });
    } else {
      await groups.updateOne({ _id: group._id }, { $pull: { members: { userId: req.user.id } }, $set: { updatedAt: new Date() } });
    }
    await evictCampusGroupMember(groupId, req.user.id);
    await emitCampusGroupChanged(groupId);
    res.send({ ok: true });
  } catch (err) { res.status(500).send("Could not leave this group."); }
});

function requireAdmin(req, res, next) {
  if (req.user.role !== "Admin") {
    return res.status(403).send("Admin access only");
  }
  next();
}

function requireFacultyOrAdmin(req, res, next) {
  if (req.user.role !== "Admin") {
    return res.status(403).send("Admin access only");
  }
  next();
}

function validateImageDataUrl(value, maxBytes) {
  if (typeof value !== "string") return false;
  const match = value.match(/^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i);
  if (!match) return false;
  const encoded = match[2];
  if (encoded.length > Math.ceil(maxBytes * 4 / 3) + 4) return false;
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > maxBytes || bytes.toString("base64") !== encoded) return false;
  const type = match[1].toLowerCase();
  if (type === "jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === "png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === "gif") return bytes.subarray(0, 6).toString("ascii").match(/^GIF8[79]a$/) !== null;
  return bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
}

function campusChatImageError(value) {
  const maxBytes = 1.5 * 1024 * 1024;
  if (typeof value !== "string" || !/^data:image\//i.test(value)) {
    return "The image couldn’t be read. Try selecting it again or choose another image.";
  }
  if (!/^data:image\/(jpeg|png|webp|gif);base64,/i.test(value)) {
    return "This image format isn’t supported. Choose a JPG, PNG, GIF, or WebP image.";
  }
  const base64 = value.slice(value.indexOf(",") + 1);
  if (base64.length > Math.ceil(maxBytes * 4 / 3) + 4) {
    return "This image is larger than 1.5 MB. Choose a smaller image.";
  }
  if (!validateImageDataUrl(value, maxBytes)) {
    return "The image file appears damaged or incomplete. Try another image.";
  }
  return null;
}

function imageFileToDataUrl(file, maxBytes) {
  if (!file || !allowedImageTypes.has(file.mimetype) || !file.buffer || file.buffer.length > maxBytes) return null;
  const value = `data:${file.mimetype};base64,${file.buffer.toString("base64")}`;
  return validateImageDataUrl(value, maxBytes) ? value : null;
}

const REPORT_REASONS = [
  "Harassment or Bullying",
  "Spam or Scam",
  "Hate Speech",
  "Inappropriate Content",
  "Impersonation",
  "Other",
];

async function getBlockedEitherWay(userId) {
  const blocked = new Set();
  if (!userId) return blocked;
  const myIdStr = String(userId);
  if (!ObjectId.isValid(myIdStr)) return blocked;
  const myObjId = new ObjectId(myIdStr);
  const userCollec = getUserCollec();

  const [currentUser, blockers] = await Promise.all([
    userCollec.findOne({ _id: myObjId }, { projection: { blockedUserIds: 1 } }),
    userCollec
      .find({ blockedUserIds: { $in: [myIdStr, myObjId] } }, { projection: { _id: 1 } })
      .toArray(),
  ]);

  for (const id of currentUser?.blockedUserIds || []) {
    const idStr = String(id);
    if (idStr && idStr !== myIdStr) blocked.add(idStr);
  }
  for (const blocker of blockers) {
    if (blocker?._id) {
      const idStr = String(blocker._id);
      if (idStr !== myIdStr) blocked.add(idStr);
    }
  }
  return blocked;
}

async function getBlockedUsersList(userId) {
  if (!userId || !ObjectId.isValid(String(userId))) return [];
  const userCollec = getUserCollec();
  const ids =
    (await userCollec.findOne({ _id: new ObjectId(String(userId)) }, { projection: { blockedUserIds: 1 } }))
      ?.blockedUserIds || [];
  if (ids.length === 0) return [];
  const parsed = ids
    .map((id) => String(id))
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));
  if (parsed.length === 0) return [];
  return userCollec
    .find(
      { _id: { $in: parsed } },
      { projection: { fullname: 1, fullName: 1, profilePhoto: 1, role: 1, department: 1 } }
    )
    .toArray();
}

function filterBlockedComments(posts, blockedSet) {
  if (!Array.isArray(posts) || posts.length === 0 || !blockedSet || blockedSet.size === 0) {
    return posts;
  }
  const isVisible = (id) => !id || !blockedSet.has(String(id));
  return posts.map((post) => {
    const comments = Array.isArray(post.comments)
      ? post.comments.filter((c) => isVisible(c?.authorId))
      : post.comments;
    const likes = Array.isArray(post.likes)
      ? post.likes.filter(isVisible)
      : post.likes;
    const poll = post.poll?.options
      ? {
        ...post.poll,
        options: post.poll.options.map((o) => ({
          ...o,
          votes: (o.votes || []).filter(isVisible),
        })),
      }
      : post.poll;
    return { ...post, comments, likes, poll };
  });
}

const POST_MEDIA_PROJECTION_STAGES = [
  {
    $addFields: {
      imageCount: { $size: { $ifNull: ["$images", []] } },
      hasAuthorPhoto: {
        $and: [
          { $eq: [{ $type: "$authorPhoto" }, "string"] },
          { $ne: ["$authorPhoto", ""] },
        ],
      },
    },
  },
  { $project: { images: 0, authorPhoto: 0 } },
];

function preparePostList(posts) {
  return posts.map((post) => {
    const images = Array.isArray(post.images) ? post.images : [];
    const { images: _images, authorPhoto, ...postData } = post;
    const imageCount = Number.isInteger(post.imageCount) ? post.imageCount : images.length;
    const hasAuthorPhoto = Boolean(
      post.hasAuthorPhoto || (typeof authorPhoto === "string" && authorPhoto.length > 0)
    );
    const keepInlineAvatar =
      typeof authorPhoto === "string" && authorPhoto.length > 0 && !authorPhoto.startsWith("data:");
    return {
      ...postData,
      hasAuthorPhoto,
      authorPhoto: keepInlineAvatar
        ? authorPhoto
        : hasAuthorPhoto && post.authorId
          ? `/users/${post.authorId}/avatar`
          : "",
      imageCount,
      imageUrls: Array.from({ length: imageCount }, (_, index) => `/post/${post._id}/image/${index}`),
    };
  });
}

async function createNotificationIfNotBlocked(notifDoc) {
  const senderStr = notifDoc?.senderId ? String(notifDoc.senderId) : null;
  const recipientStr = notifDoc?.recipientId ? String(notifDoc.recipientId) : null;
  if (senderStr && recipientStr && senderStr !== recipientStr) {
    const blockedSet = await getBlockedEitherWay(senderStr);
    if (blockedSet.has(recipientStr)) return false;
  }
  await getNotifCollec().insertOne(notifDoc);
  return true;
}

async function emitToRoomExcludingBlocked(chatRoom, senderId, eventName, payload, precomputedBlockedSet) {
  const blockedSet = precomputedBlockedSet || (await getBlockedEitherWay(senderId));
  const sockets = await io.in(chatRoom).fetchSockets();
  for (const recipientSocket of sockets) {
    const liveSocket = io.sockets.sockets.get(recipientSocket.id);
    const recipientUser = recipientSocket.data?.user || liveSocket?.user;
    const recipientId = recipientUser?.id ? String(recipientUser.id) : null;
    if (!recipientId) continue;
    if (blockedSet.has(recipientId)) continue;
    recipientSocket.emit(eventName, payload);
  }
}

async function resolveCampusMentions(rawMentions, { senderId, role, memberIds } = {}) {
  const requested = [...new Set((Array.isArray(rawMentions) ? rawMentions : []).map(String)
    .filter((id) => ObjectId.isValid(id) && id !== String(senderId)))].slice(0, 10);
  if (!requested.length) return [];
  const blocked = await getBlockedEitherWay(senderId);
  const query = {
    _id: { $in: requested.map((id) => new ObjectId(id)) },
    emailVerified: true,
    accountStatus: { $nin: ["suspended", "pending"] },
  };
  if (Array.isArray(memberIds)) query._id.$in = query._id.$in.filter((id) => memberIds.includes(id.toString()));
  else query.role = role;
  const users = await getUserCollec().find(query, { projection: { fullname: 1 } }).toArray();
  return users.filter((user) => !blocked.has(user._id.toString())).map((user) => ({
    userId: user._id.toString(), fullname: user.fullname || "Campus user",
  }));
}

async function notifyCampusMentions(mentions, senderId, sender, room, messageText) {
  await Promise.all((mentions || []).map(async (mention) => {
    try {
      await createNotificationIfNotBlocked({
        recipientId: new ObjectId(mention.userId),
        senderId: new ObjectId(senderId),
        senderName: sender.fullname || "Campus user",
        senderPhoto: sender.profilePhoto || "",
        type: "chat_mention",
        status: "unread",
        chatKind: room.kind,
        groupId: room.id,
        groupName: room.name,
        messageText: (messageText || "").slice(0, 180),
        createdAt: new Date(),
      });
    } catch (err) { console.error("Campus chat mention notification error:", err.message); }
  }));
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

async function canViewPost(viewerId, post) {
  if (!post?.authorId || !ObjectId.isValid(post.authorId)) return true;
  const author = await getUserCollec().findOne({ _id: new ObjectId(post.authorId) }, { projection: { isPrivate: 1 } });
  return !author || canViewUserPosts(viewerId, { ...author, _id: new ObjectId(post.authorId) });
}

async function filterPostsForViewer(posts, viewerId) {
  if (!posts.length) return posts;
  const authorIds = [...new Map(posts.filter((post) => post.authorId).map((post) => [String(post.authorId), ObjectId.isValid(post.authorId) ? new ObjectId(post.authorId) : post.authorId])).values()];
  const [blockedSet, privateAuthors] = await Promise.all([
    getBlockedEitherWay(viewerId),
    authorIds.length
      ? getUserCollec().find({ _id: { $in: authorIds }, isPrivate: true }, { projection: { _id: 1 } }).toArray()
      : Promise.resolve([]),
  ]);
  const nonBlockedPosts =
    blockedSet.size > 0
      ? posts.filter((post) => !post.authorId || !blockedSet.has(String(post.authorId)))
      : posts;
  const visiblePosts = filterBlockedComments(nonBlockedPosts, blockedSet);
  if (!visiblePosts.length || !privateAuthors.length) return visiblePosts;
  const privateIds = privateAuthors.map((user) => user._id);
  const currentIds = [new ObjectId(viewerId), String(viewerId)];
  const follows = await getFollowCollec().find({ followerId: { $in: currentIds }, followingId: { $in: privateIds }, status: "accepted" }).toArray();
  const allowed = new Set([String(viewerId), ...follows.map((follow) => String(follow.followingId))]);
  return visiblePosts.filter((post) => !privateIds.some((id) => String(id) === String(post.authorId)) || allowed.has(String(post.authorId)));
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

app.post("/register", limitRegistration, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const { fullname, email, password, role, studentId, year, department } = req.body || {};
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!fullname?.trim() || !/^\S+@\S+\.\S+$/.test(normalizedEmail) || typeof password !== "string" || password.length < 8) {
      return res.status(400).send("Enter your name, a valid campus email, and a password with at least 8 characters.");
    }
    if (!['Student', 'Faculty'].includes(role)) return res.status(400).send("Registration is available for students and faculty only.");
    if (!campusDomains().length) return res.status(503).send("Campus registration is not configured. Ask an administrator to set CAMPUS_EMAIL_DOMAINS.");
    if (!isCampusEmail(normalizedEmail)) return res.status(403).send("Use an email address from your campus domain.");
    if (!smtpTransport()) return res.status(503).send("Email verification is not configured. Ask an administrator to configure SMTP.");
    if (!department?.trim()) return res.status(400).send("Select your department.");
    if (role === "Student" && (!studentId?.trim() || !["1", "2", "3", "4"].includes(String(year)))) {
      return res.status(400).send("Students must provide a college ID and year.");
    }
    const existingUser = await userCollec.findOne({ email: normalizedEmail });
    if (existingUser) return res.status(409).send(existingUser.emailVerified ? "An account with this email already exists." : "This email already has a pending verification. Use the resend code option.");

    const verificationCode = String(crypto.randomInt(0, 1000000)).padStart(6, "0");

    const user = {
      fullname: fullname.trim().slice(0, 100), email: normalizedEmail,
      password: bcrypt.hashSync(password, 12), role,
      department: department.trim().slice(0, 100),
      accountStatus: role === "Faculty" ? "pending" : "active",
      emailVerified: false,
      verificationCodeHash: hashVerificationCode(verificationCode),
      verificationExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      verificationAttempts: 0,
      verificationLastSentAt: new Date(),
      ...(role === "Student" ? { studentId: studentId.trim().slice(0, 50), year: String(year) } : {}),
      createdAt: new Date(),
    };
    const insert = await userCollec.insertOne(user);
    try {
      await emailVerificationCode(normalizedEmail, verificationCode);
    } catch (mailError) {
      await userCollec.deleteOne({ _id: insert.insertedId });
      console.error("Verification email could not be sent:", mailError.message);
      return res.status(503).send("Could not send the verification email. Check the mail settings and try again.");
    }
    res.status(201).send("A 6-digit verification code was sent to your campus email.");
  } catch (err) {
    if (err.code === 11000) return res.status(409).send("An account with this email already exists.");
    res.status(500).send("Could not create the account.");
  }
});

app.post("/verify-email", limitVerification, async (req, res) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    if (!campusDomains().length || !isCampusEmail(email)) return res.status(403).send("Use an email address from your campus domain.");
    if (!/^\d{6}$/.test(code)) return res.status(400).send("Enter the 6-digit code from your email.");
    const userCollec = getUserCollec();
    const user = await userCollec.findOne({ email, emailVerified: { $ne: true } });
    if (!user || !user.verificationCodeHash || !user.verificationExpiresAt || user.verificationExpiresAt < new Date() || (user.verificationAttempts || 0) >= 5) {
      return res.status(400).send("This code is invalid or expired. Request a new code.");
    }
    const supplied = Buffer.from(hashVerificationCode(code), "hex");
    const stored = Buffer.from(user.verificationCodeHash, "hex");
    if (supplied.length !== stored.length || !crypto.timingSafeEqual(supplied, stored)) {
      await userCollec.updateOne({ _id: user._id }, { $inc: { verificationAttempts: 1 } });
      return res.status(400).send("Incorrect verification code.");
    }
    await userCollec.updateOne({ _id: user._id }, { $set: { emailVerified: true, emailVerifiedAt: new Date() }, $unset: { verificationCodeHash: "", verificationExpiresAt: "", verificationAttempts: "", verificationLastSentAt: "" } });
    res.send(user.role === "Faculty" ? "Email verified. Your account is now waiting for administrator approval." : "Email verified. You can now log in.");
  } catch {
    res.status(500).send("Could not verify the email address.");
  }
});

app.post("/resend-verification", limitResendCode, async (req, res) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!isCampusEmail(email) || !smtpTransport()) return res.send("If the account needs verification, a code will be sent.");
    const userCollec = getUserCollec();
    const user = await userCollec.findOne({ email, emailVerified: { $ne: true } });
    if (!user) return res.send("If the account needs verification, a code will be sent.");
    if (user.verificationLastSentAt && Date.now() - new Date(user.verificationLastSentAt).getTime() < 60_000) {
      return res.send("Please wait one minute before requesting another code.");
    }
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    await emailVerificationCode(email, code);
    await userCollec.updateOne({ _id: user._id }, { $set: { verificationCodeHash: hashVerificationCode(code), verificationExpiresAt: new Date(Date.now() + 10 * 60 * 1000), verificationAttempts: 0, verificationLastSentAt: new Date() } });
    res.send("A new verification code was sent if the account is registered.");
  } catch {
    res.status(503).send("Could not send a verification code. Try again later.");
  }
});

app.post("/login", limitLogin, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let { email, password } = req.body;
    email = typeof email === "string" ? email.trim().toLowerCase() : "";

    let obj = await userCollec.findOne({ email });
    if (!obj) return res.status(400).send("User not found");

    let ok = bcrypt.compareSync(password, obj.password);
    if (!ok) return res.status(400).send("Password incorrect");

    if (obj.emailVerified !== true) return res.status(403).send("Verify your campus email before logging in.");

    if (obj.role === "Faculty" && obj.accountStatus === "pending") {
      return res.status(403).send("Your account is pending admin approval");
    }

    if (obj.accountStatus === "suspended") {
      return res.status(403).send("Your account has been suspended");
    }

    let token = jwt.sign({ id: obj._id, role: obj.role }, SECRET, { expiresIn: "1d" });
    res.cookie("token", token, { ...getAuthCookieOptions(), maxAge: 24 * 60 * 60 * 1000 });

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
    const [{ followerCount, followingCount }, obj, postCount] = await Promise.all([
      syncUserFollowCounts(_id),
      userCollec.findOne({ _id }, { projection: { password: 0 } }),
      postCollec.countDocuments({ authorId: _id, archived: { $ne: true } }),
    ]);
    if (!obj) return res.status(404).send("User not found");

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

    const [blockedSet, { followerCount, followingCount }, user] = await Promise.all([
      req.user.id !== req.params.userId ? getBlockedEitherWay(req.user.id) : Promise.resolve(new Set()),
      syncUserFollowCounts(targetId),
      userCollec.findOne({ _id: targetId }, { projection: { password: 0 } }),
    ]);
    if (req.user.id !== req.params.userId && blockedSet.has(req.params.userId)) {
      return res.status(404).send("User not found");
    }
    if (!user) return res.status(404).send("User not found");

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

    const postCount = user.isPrivate && !["self", "following"].includes(relationshipStatus)
      ? 0
      : await postCollec.countDocuments({ authorId: targetId, archived: { $ne: true } });

    res.send({ ...user, followerCount, followingCount, following: followingCount, followers: followerCount, postCount, relationshipStatus });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/logout", (req, res) => {
  res.clearCookie("token", getAuthCookieOptions());
  res.send("Logged out successfully");
});

app.patch("/settings/privacy", auth, async (req, res) => {
  if (typeof req.body?.isPrivate !== "boolean") return res.status(400).send("isPrivate must be boolean");
  await getUserCollec().updateOne({ _id: new ObjectId(req.user.id) }, { $set: { isPrivate: req.body.isPrivate } });
  res.send({ isPrivate: req.body.isPrivate });
});

app.get("/settings/blocked", auth, async (req, res) => {
  try {
    res.send(await getBlockedUsersList(req.user.id));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/settings/blocked/:userId", auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const followCollec = getFollowCollec();
    const notifCollec = getNotifCollec();

    if (!ObjectId.isValid(req.params.userId)) {
      return res.status(400).send("Invalid user ID");
    }

    if (req.params.userId === req.user.id) {
      return res.status(400).send("You cannot block yourself");
    }

    const blockerObjId = new ObjectId(req.user.id);
    const targetObjId = new ObjectId(req.params.userId);

    const [blocker, target] = await Promise.all([
      userCollec.findOne({ _id: blockerObjId }, { projection: { role: 1 } }),
      userCollec.findOne({ _id: targetObjId }, { projection: { role: 1 } }),
    ]);

    if (!target) {
      return res.status(404).send("User not found");
    }

    const blockerRole = blocker?.role || req.user.role;
    if (blockerRole !== "Student" || target.role !== "Student") {
      return res.status(403).send("Only student-to-student blocking is allowed");
    }

    await userCollec.updateOne(
      { _id: blockerObjId },
      { $addToSet: { blockedUserIds: req.params.userId } }
    );

    await followCollec.deleteMany({
      $or: [
        {
          followerId: { $in: [blockerObjId, req.user.id] },
          followingId: { $in: [targetObjId, req.params.userId] },
        },
        {
          followerId: { $in: [targetObjId, req.params.userId] },
          followingId: { $in: [blockerObjId, req.user.id] },
        },
      ],
    });

    await notifCollec.deleteMany({
      type: "follow_request",
      status: "pending",
      $or: [
        {
          recipientId: { $in: [targetObjId, req.params.userId] },
          senderId: { $in: [blockerObjId, req.user.id] },
        },
        {
          recipientId: { $in: [blockerObjId, req.user.id] },
          senderId: { $in: [targetObjId, req.params.userId] },
        },
      ],
    });

    await Promise.all([
      syncUserFollowCounts(blockerObjId),
      syncUserFollowCounts(targetObjId),
    ]);

    res.send(await getBlockedUsersList(req.user.id));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.delete("/settings/blocked/:userId", auth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.userId)) {
      return res.status(400).send("Invalid user ID");
    }
    await getUserCollec().updateOne(
      { _id: new ObjectId(req.user.id) },
      { $pull: { blockedUserIds: { $in: [req.params.userId, new ObjectId(req.params.userId)] } } }
    );
    res.send(await getBlockedUsersList(req.user.id));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

async function ensurePostCanBeSaved(postIdStr, viewerId) {
  if (!ObjectId.isValid(postIdStr)) {
    return { ok: false, status: 400, message: "Invalid post ID" };
  }
  const postId = new ObjectId(postIdStr);
  const post = await getPostCollec().findOne({ _id: postId });
  if (!post) {
    return { ok: false, status: 404, message: "Post not found" };
  }
  if (!(await canViewPost(viewerId, post))) {
    return { ok: false, status: 403, message: "Follow this private account to save its posts." };
  }
  const blockedSet = await getBlockedEitherWay(viewerId);
  if (post.authorId && blockedSet.has(String(post.authorId))) {
    return { ok: false, status: 403, message: "Cannot interact with this post" };
  }
  return { ok: true, postId, post };
}

async function getUserSavedCollectionsPayload(viewerId) {
  const userObjId = new ObjectId(viewerId);
  const user = await getUserCollec().findOne(
    { _id: userObjId },
    { projection: { savedPostIds: 1, savedCollections: 1 } }
  );
  const allIdSet = new Set();
  for (const rawId of user?.savedPostIds || []) {
    if (ObjectId.isValid(rawId)) allIdSet.add(String(rawId));
  }
  for (const col of user?.savedCollections || []) {
    for (const rawId of col?.postIds || []) {
      if (ObjectId.isValid(rawId)) allIdSet.add(String(rawId));
    }
  }
  const objectIds = [...allIdSet].map((id) => new ObjectId(id));
  const posts = objectIds.length
    ? await getPostCollec()
        .aggregate([
          { $match: { _id: { $in: objectIds } } },
          { $sort: { createdAt: -1 } },
          {
            $project: {
              _id: 1,
              authorId: 1,
              caption: 1,
              "poll.question": 1,
              createdAt: 1,
              imageCount: { $size: { $ifNull: ["$images", []] } },
            },
          },
        ])
        .toArray()
    : [];
  const visiblePosts = await filterPostsForViewer(posts, viewerId);
  return buildSavedCollectionsPayload(user, visiblePosts);
}

app.get("/settings/posts/:kind", auth, async (req, res) => {
  try {
    const id = new ObjectId(req.user.id);
    let filter;
    if (req.params.kind === "liked") {
      filter = { likes: { $in: [id, req.user.id] } };
    } else if (req.params.kind === "saved") {
      const user = await getUserCollec().findOne(
        { _id: id },
        { projection: { savedPostIds: 1, savedCollections: 1 } }
      );
      const collectionId = req.query.collectionId;
      let targetIds;
      if (collectionId && collectionId !== "all") {
        if (!ObjectId.isValid(collectionId)) {
          return res.status(400).send("Invalid collection ID");
        }
        const collection = (user?.savedCollections || []).find(
          (col) => String(col._id) === String(collectionId)
        );
        if (!collection) {
          return res.status(404).send("Collection not found");
        }
        targetIds = collection.postIds || [];
      } else {
        targetIds = user?.savedPostIds || [];
      }
      if (!targetIds.length) {
        return res.send(req.query.summary === "1" ? { count: 0 } : []);
      }
      filter = {
        _id: { $in: targetIds.map((x) => (ObjectId.isValid(x) ? new ObjectId(x) : x)) },
      };
    } else {
      return res.status(404).send("Unknown collection");
    }

    if (req.query.summary === "1") {
      const posts = await getPostCollec()
        .find(filter, { projection: { _id: 1, authorId: 1 } })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray();
      const visible = await filterPostsForViewer(posts, req.user.id);
      return res.send({ count: visible.length });
    }

    const posts = await getPostCollec()
      .aggregate([
        { $match: filter },
        { $sort: { createdAt: -1 } },
        { $limit: 100 },
        ...POST_MEDIA_PROJECTION_STAGES,
      ])
      .toArray();
    const visiblePosts = await filterPostsForViewer(posts, req.user.id);
    res.send(preparePostList(visiblePosts));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/saved/collections", auth, async (req, res) => {
  try {
    const payload = await getUserSavedCollectionsPayload(req.user.id);
    res.send(payload);
  } catch {
    res.status(500).send("Could not load saved collections.");
  }
});

app.post("/saved/collections", auth, async (req, res) => {
  try {
    const validation = normalizeCollectionName(req.body?.name);
    if (!validation.valid) return res.status(400).send(validation.error);

    const userId = new ObjectId(req.user.id);
    const user = await getUserCollec().findOne(
      { _id: userId },
      { projection: { savedCollections: 1 } }
    );
    if (hasDuplicateCollectionName(user?.savedCollections || [], validation.name)) {
      return res.status(409).send("A collection with this name already exists.");
    }

    let postObjId = null;
    if (req.body?.postId !== undefined && req.body?.postId !== null && req.body?.postId !== "") {
      const check = await ensurePostCanBeSaved(req.body.postId, req.user.id);
      if (!check.ok) return res.status(check.status).send(check.message);
      postObjId = check.postId;
    }

    const now = new Date();
    const newCollection = {
      _id: new ObjectId(),
      name: validation.name,
      postIds: postObjId ? [postObjId] : [],
      createdAt: now,
      updatedAt: now,
    };

    const updateDoc = { $push: { savedCollections: newCollection } };
    if (postObjId) {
      updateDoc.$addToSet = { savedPostIds: postObjId };
    }

    await getUserCollec().updateOne({ _id: userId }, updateDoc);
    const payload = await getUserSavedCollectionsPayload(req.user.id);
    const created = payload.collections.find((c) => c._id === String(newCollection._id));
    res.status(201).send({
      collection: created || {
        ...newCollection,
        _id: String(newCollection._id),
        postIds: newCollection.postIds.map(String),
        postCount: newCollection.postIds.length,
        coverImages: [],
        coverText: "",
      },
      ...payload,
    });
  } catch {
    res.status(500).send("Could not create saved collection.");
  }
});

app.patch("/saved/collections/:collectionId", auth, async (req, res) => {
  try {
    const { collectionId } = req.params;
    if (!ObjectId.isValid(collectionId)) return res.status(400).send("Invalid collection ID");

    const validation = normalizeCollectionName(req.body?.name);
    if (!validation.valid) return res.status(400).send(validation.error);

    const userId = new ObjectId(req.user.id);
    const user = await getUserCollec().findOne(
      { _id: userId },
      { projection: { savedCollections: 1 } }
    );
    const exists = (user?.savedCollections || []).some(
      (col) => String(col._id) === String(collectionId)
    );
    if (!exists) return res.status(404).send("Collection not found");

    if (hasDuplicateCollectionName(user?.savedCollections || [], validation.name, collectionId)) {
      return res.status(409).send("A collection with this name already exists.");
    }

    await getUserCollec().updateOne(
      { _id: userId, "savedCollections._id": new ObjectId(collectionId) },
      {
        $set: {
          "savedCollections.$.name": validation.name,
          "savedCollections.$.updatedAt": new Date(),
        },
      }
    );
    res.send(await getUserSavedCollectionsPayload(req.user.id));
  } catch {
    res.status(500).send("Could not rename collection.");
  }
});

app.delete("/saved/collections/:collectionId", auth, async (req, res) => {
  try {
    const { collectionId } = req.params;
    if (!ObjectId.isValid(collectionId)) return res.status(400).send("Invalid collection ID");

    const userId = new ObjectId(req.user.id);
    const result = await getUserCollec().updateOne(
      { _id: userId },
      { $pull: { savedCollections: { _id: new ObjectId(collectionId) } } }
    );
    if (!result.matchedCount) return res.status(404).send("Collection not found");

    res.send(await getUserSavedCollectionsPayload(req.user.id));
  } catch {
    res.status(500).send("Could not delete collection.");
  }
});

app.patch("/saved/collections/:collectionId/posts/:postId", auth, async (req, res) => {
  try {
    const { collectionId, postId } = req.params;
    if (!ObjectId.isValid(collectionId)) return res.status(400).send("Invalid collection ID");

    const check = await ensurePostCanBeSaved(postId, req.user.id);
    if (!check.ok) return res.status(check.status).send(check.message);

    const userId = new ObjectId(req.user.id);
    const colObjId = new ObjectId(collectionId);
    const user = await getUserCollec().findOne(
      { _id: userId },
      { projection: { savedCollections: 1 } }
    );
    const collection = (user?.savedCollections || []).find(
      (col) => String(col._id) === String(colObjId)
    );
    if (!collection) return res.status(404).send("Collection not found");

    const currentlyIn = (collection.postIds || []).some((id) => String(id) === String(check.postId));
    const action = req.body?.action;
    const shouldAdd = action === "add" ? true : action === "remove" ? false : !currentlyIn;

    if (shouldAdd) {
      await getUserCollec().updateOne(
        { _id: userId, "savedCollections._id": colObjId },
        {
          $addToSet: {
            "savedCollections.$.postIds": check.postId,
            savedPostIds: check.postId,
          },
          $set: { "savedCollections.$.updatedAt": new Date() },
        }
      );
    } else {
      await getUserCollec().updateOne(
        { _id: userId, "savedCollections._id": colObjId },
        {
          $pull: { "savedCollections.$.postIds": { $in: [check.postId, check.postId.toString()] } },
          $set: { "savedCollections.$.updatedAt": new Date() },
        }
      );
    }

    const payload = await getUserSavedCollectionsPayload(req.user.id);
    res.send({
      inCollection: shouldAdd,
      saved: payload.savedPostIds.includes(String(check.postId)),
      ...payload,
    });
  } catch {
    res.status(500).send("Could not update saved collection.");
  }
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

app.patch("/profile/update", auth, profileImageUpload.single("profilePhoto"), async (req, res) => {
  try {
    const userCollec = getUserCollec();
    let _id = new ObjectId(req.user.id);

    let allowedUpdates = {};
    if (req.file) {
      const photo = imageFileToDataUrl(req.file, 1024 * 1024);
      if (!photo) return res.status(400).send("Profile photo content is not a valid JPEG, PNG, GIF, or WebP image.");
      allowedUpdates.profilePhoto = photo;
    }
    if (req.body.profilePhoto) return res.status(400).send("Upload profile photos as a file.");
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

app.post(["/createPost", "/post"], auth, postImageUpload.array("images", 10), async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const userCollec = getUserCollec();

    if (!req.user?.id || !ObjectId.isValid(req.user.id)) {
      return res.status(401).send("Invalid user session. Please log in again.");
    }

    const authorObjectId = new ObjectId(req.user.id);
    const authorUser = await userCollec.findOne({ _id: authorObjectId });

    const caption = typeof req.body.caption === "string" ? req.body.caption.trim().slice(0, 2200) : "";
    const title = typeof req.body.title === "string" ? req.body.title.trim().slice(0, 120) : "";
    const images = req.files?.length
      ? req.files.map((file) => imageFileToDataUrl(file, 2 * 1024 * 1024))
      : (req.body.images ?? (req.body.image ? [req.body.image] : []));
    if (!Array.isArray(images) || images.length > 10) return res.status(400).send("Posts may contain up to 10 images.");
    if (images.some((image) => !image || !validateImageDataUrl(image, 2 * 1024 * 1024))) {
      return res.status(400).send("Every post image must be a valid JPEG, PNG, GIF, or WebP image up to 2 MB.");
    }
    const now = new Date();
    const authorRole = authorUser?.role || req.user.role || "Student";
    const isStudentAuthor = authorRole === "Student";
    const pollCheck = parseAndValidatePoll(req.body.poll, { now });
    if (!pollCheck.valid) {
      return res.status(400).send(pollCheck.error);
    }
    const poll = pollCheck.poll;
    const category = req.body.category || "general";
    if (category === "event" && !poll) return res.status(400).send("Event posts require a poll.");

    const scheduleInCalendarFlag =
      req.body.scheduleInCalendar === true || req.body.scheduleInCalendar === "true";
    const hasDirectEventPayload =
      scheduleInCalendarFlag ||
      req.body.hasEventDetails === true ||
      req.body.hasEventDetails === "true" ||
      Boolean(req.body.eventStart) ||
      Boolean(req.body.eventDate) ||
      Boolean(req.body.eventTitle) ||
      Boolean(req.body.eventEnd) ||
      Boolean(req.body.eventLocation) ||
      Boolean(req.body.eventDescription);

    if (isStudentAuthor && ((!poll && hasDirectEventPayload) || scheduleInCalendarFlag)) {
      return res.status(403).send("Only faculty can schedule events directly.");
    }

    if (isStudentAuthor && poll && typeof poll.scheduleWinner !== "boolean") {
      poll.scheduleWinner = false;
    }

    let eventDetails = null;
    if (isStudentAuthor && poll) {
      if (poll.scheduleWinner) {
        const eventCheck = parseAndValidateEventDetails(req.body, {
          isAnnouncement: false,
          requireFuture: true,
          now,
        });
        if (!eventCheck.valid) {
          return res.status(400).send(eventCheck.error);
        }
        if (!eventCheck.eventDetails) {
          return res.status(400).send("Please select a valid event date and start time.");
        }
        eventDetails = eventCheck.eventDetails;
      }
    } else {
      const eventCheck = parseAndValidateEventDetails(req.body, {
        isAnnouncement: !poll,
        now,
      });
      if (!eventCheck.valid) {
        return res.status(400).send(eventCheck.error);
      }
      eventDetails = eventCheck.eventDetails;
    }

    if (!caption && !req.body.images?.length && !req.body.image && !eventDetails?.eventTitle) {
      return res.status(400).send("Post must contain text or at least one image.");
    }

    if (!poll && eventDetails) {
      const calendarCollec = getCalendarEventCollec();
      const eventDoc = {
        title: eventDetails.eventTitle,
        eventStart: eventDetails.eventStart,
        eventEnd: eventDetails.eventEnd,
        location: eventDetails.eventLocation,
        description: eventDetails.eventDescription || caption,
        sourceType: "post",
        createdBy: authorObjectId,
        createdByName: authorUser?.fullname || "Campus user",
        createdByRole: authorRole,
        isPrivateSource: Boolean(authorUser?.isPrivate),
        createdAt: now,
      };
      const calRes = await calendarCollec.insertOne(eventDoc);
      const calendarEvent = {
        ...eventDoc,
        _id: calRes.insertedId,
        eventStart: eventDoc.eventStart instanceof Date ? eventDoc.eventStart.toISOString() : eventDoc.eventStart,
        eventEnd: eventDoc.eventEnd instanceof Date ? eventDoc.eventEnd.toISOString() : eventDoc.eventEnd || null,
      };
      const timeZone =
        typeof req.body.timeZone === "string" && req.body.timeZone.trim()
          ? req.body.timeZone.trim()
          : undefined;
      const notificationCount = await notifyAllUsersOfNewEvent({
        event: { ...eventDoc, _id: calRes.insertedId },
        creatorId: authorObjectId,
        creatorName: authorUser?.fullname || "Campus user",
        timeZone,
        getUserCollec,
        getNotifCollec,
        now,
      });

      return res.status(201).json({
        directEvent: true,
        calendarEventId: calRes.insertedId,
        calendarEvent,
        notificationCount,
      });
    }

    const newPost = {
      title: title || eventDetails?.eventTitle || "",
      caption,
      category,
      location: req.body.location || eventDetails?.eventLocation || "",
      driveLink: req.body.driveLink || "",
      images,
      song: req.body.song || "",
      poll,
      ...(eventDetails
        ? {
            eventDetails,
            eventDate: eventDetails.eventStart,
          }
        : {}),
      archived: false,
      flagged: false,
      likes: [],
      likeEvents: [],
      authorId: authorObjectId,
      authorName: authorUser?.fullname || "Campus User",
      authorPhoto: authorUser?.profilePhoto || "",
      authorRole: authorUser?.role || req.user.role || "Student",
      createdAt: now,
    };

    const result = await postCollec.insertOne(newPost);

    const responsePost = poll ? serializePollPost({ ...newPost, _id: result.insertedId }, now) : { ...newPost, _id: result.insertedId };
    res.status(201).json(responsePost);
  } catch (err) {
    console.error(">>> ERROR CREATING POST:", err);
    res.status(500).send(err.message);
  }
});

app.get(["/getPosts", "/post"], auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const parsedLimit = Number.parseInt(req.query.limit, 10);
    const parsedPage = Number.parseInt(req.query.page, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 50) : 30;
    const page = Number.isFinite(parsedPage) ? Math.max(parsedPage, 0) : 0;
    // Polls are collected in Events, and direct events belong exclusively on the Calendar.
    // Exclude both before pagination so they never take up feed slots.
    const fetchedPosts = await postCollec
      .aggregate([
        {
          $match: {
            archived: { $ne: true },
            poll: null,
            calendarEventId: { $exists: false },
            "eventDetails.eventStart": { $exists: false },
          },
        },
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: page * limit },
        { $limit: limit + 1 },
        ...POST_MEDIA_PROJECTION_STAGES,
      ])
      .toArray();
    const hasMore = fetchedPosts.length > limit;
    res.set("X-Has-More", String(hasMore));
    const visiblePosts = await filterPostsForViewer(fetchedPosts.slice(0, limit), req.user.id);
    res.send(preparePostList(visiblePosts));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

function parseDataUrlImage(dataUrl) {
  if (typeof dataUrl !== "string") return null;
  const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match) return null;
  return {
    mimeType: match[1].toLowerCase(),
    buffer: Buffer.from(match[2], "base64"),
  };
}

app.get("/events", auth, async (req, res) => {
  try {
    const now = new Date();
    const postCollec = getPostCollec();

    const activeDeadlineFilter = {
      "poll.closed": { $ne: true },
      $or: [
        { "poll.deadline": null },
        { "poll.deadline": { $exists: false } },
        { "poll.deadline": { $gt: now } },
      ],
    };

    if (req.query.summary === "1") {
      const summaryPosts = await postCollec
        .find(
          {
            archived: { $ne: true },
            "poll.question": { $type: "string" },
            "poll.options.0": { $exists: true },
            ...activeDeadlineFilter,
          },
          { projection: { _id: 1, authorId: 1, createdAt: 1 } }
        )
        .sort({ createdAt: -1 })
        .limit(40)
        .toArray();
      const visibleSummary = await filterPostsForViewer(summaryPosts, req.user.id);
      return res.send(
        visibleSummary.map((p) => ({ _id: p._id, createdAt: p.createdAt }))
      );
    }

    await cleanupExpiredDeadlinePolls({
      getPostCollec,
      getPollVoteCollec,
      getCalendarEventCollec,
      now,
    });

    const posts = await postCollec
      .aggregate([
        {
          $match: {
            archived: { $ne: true },
            "poll.question": { $type: "string" },
            "poll.options.0": { $exists: true },
            ...activeDeadlineFilter,
          },
        },
        { $sort: { createdAt: -1 } },
        { $limit: 50 },
        {
          $addFields: {
            imageCount: { $cond: [{ $isArray: "$images" }, { $size: "$images" }, 0] },
            hasAuthorPhoto: {
              $and: [
                { $eq: [{ $type: "$authorPhoto" }, "string"] },
                { $ne: ["$authorPhoto", ""] },
              ],
            },
          },
        },
        { $project: { images: 0, authorPhoto: 0, comments: 0 } },
      ])
      .toArray();

    const visible = await filterPostsForViewer(posts, req.user.id);
    const enriched = await Promise.all(
      visible.map(async (post) => {
        let current = post;
        if (
          current.poll &&
          isPollClosed(current.poll, now) &&
          (current.eventDetails?.eventStart || current.eventDate) &&
          !current.poll.calendarEventId
        ) {
          const generated = await ensureWinningCalendarEventForPoll({
            post: current,
            getPostCollec,
            getCalendarEventCollec,
            now,
          });
          if (generated) {
            current = {
              ...current,
              poll: {
                ...current.poll,
                closed: true,
                winningOptionText: generated.title,
                calendarEventId: generated._id,
              },
            };
          }
        }
        return serializePollPost(current, now);
      })
    );
    const linkedIds = [
      ...new Map(
        enriched
          .filter((p) => p.poll?.calendarEventId && ObjectId.isValid(p.poll.calendarEventId))
          .map((p) => [String(p.poll.calendarEventId), new ObjectId(p.poll.calendarEventId)])
      ).values(),
    ];
    if (linkedIds.length > 0) {
      const calDocs = await getCalendarEventCollec()
        .find({ _id: { $in: linkedIds } })
        .toArray();
      const calMap = new Map(calDocs.map((c) => [String(c._id), c]));
      for (const item of enriched) {
        if (item.poll?.calendarEventId) {
          const ev = calMap.get(String(item.poll.calendarEventId));
          if (ev) {
            item.calendarEvent = {
              ...ev,
              eventStart: ev.eventStart instanceof Date ? ev.eventStart.toISOString() : ev.eventStart,
              updatedAt: ev.updatedAt instanceof Date ? ev.updatedAt.toISOString() : ev.updatedAt || null,
            };
          }
        }
      }
    }
    res.send(enriched);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/post/:id/image/:index", auth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid post ID");
    }
    const idx = Number.parseInt(req.params.index, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx > 20) {
      return res.status(400).send("Invalid image index");
    }
    const post = await getPostCollec().findOne(
      { _id: new ObjectId(req.params.id), archived: { $ne: true } },
      { projection: { authorId: 1, archived: 1, images: { $slice: [idx, 1] } } }
    );
    if (!post) return res.status(404).send("Post not found");
    if (!(await canViewPost(req.user.id, post))) {
      return res.status(403).send("Follow this private account to view this media.");
    }
    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (post.authorId && blockedSet.has(String(post.authorId))) {
      return res.status(403).send("Cannot view this media");
    }
    const parsed = parseDataUrlImage(post.images?.[0]);
    if (!parsed) return res.status(404).send("Image not found");
    res.set("Content-Type", parsed.mimeType);
    res.set("Cache-Control", "private, max-age=1800");
    return res.send(parsed.buffer);
  } catch (err) {
    return res.status(500).send(err.message);
  }
});

app.get("/users/:id/avatar", auth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid user ID");
    }
    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (blockedSet.has(String(req.params.id))) {
      return res.status(404).send("Avatar not found");
    }
    const user = await getUserCollec().findOne(
      { _id: new ObjectId(req.params.id) },
      { projection: { profilePhoto: 1 } }
    );
    const parsed = parseDataUrlImage(user?.profilePhoto);
    if (!parsed) return res.status(404).send("Avatar not found");
    res.set("Content-Type", parsed.mimeType);
    res.set("Cache-Control", "private, max-age=300");
    return res.send(parsed.buffer);
  } catch (err) {
    return res.status(500).send(err.message);
  }
});

app.get("/calendar", auth, async (req, res) => {
  try {
    const now = new Date();
    const calendarCollec = getCalendarEventCollec();

    await cleanupExpiredDeadlinePolls({
      getPostCollec,
      getPollVoteCollec,
      getCalendarEventCollec,
      now,
    });

    const rawEvents = await calendarCollec.find({}).sort({ eventStart: 1, _id: 1 }).limit(300).toArray();

    // Enforce post privacy only when an announcement came from a private author;
    // all non-private campus events are shared uniformly across authenticated users.
    const privateAuthorIds = [
      ...new Map(
        rawEvents
          .filter((ev) => ev.isPrivateSource && ev.createdBy && ObjectId.isValid(ev.createdBy))
          .map((ev) => [String(ev.createdBy), new ObjectId(ev.createdBy)])
      ).values(),
    ];

    let visiblePrivateAuthors = new Set();
    if (privateAuthorIds.length) {
      const follows = await getFollowCollec()
        .find({
          followerId: { $in: [new ObjectId(req.user.id), String(req.user.id)] },
          followingId: { $in: privateAuthorIds },
          status: "accepted",
        })
        .toArray();
      visiblePrivateAuthors = new Set([
        String(req.user.id),
        ...follows.map((f) => String(f.followingId)),
      ]);
    }

    const visibleEvents = rawEvents.filter((ev) => {
      if (!ev.isPrivateSource) return true;
      return ev.createdBy && visiblePrivateAuthors.has(String(ev.createdBy));
    });

    const missingRoleOwnerIds = [
      ...new Map(
        visibleEvents
          .filter((ev) => !(ev.createdByRole || ev.pollCreatorRole))
          .map((ev) => ev.pollCreatorId || ev.createdBy)
          .filter((id) => id && ObjectId.isValid(id))
          .map((id) => [String(id), new ObjectId(id)])
      ).values(),
    ];
    const ownerRoleMap = new Map();
    if (missingRoleOwnerIds.length > 0) {
      const owners = await getUserCollec()
        .find({ _id: { $in: missingRoleOwnerIds } }, { projection: { role: 1 } })
        .toArray();
      for (const owner of owners) {
        ownerRoleMap.set(String(owner._id), owner.role || "");
      }
    }

    const formatted = visibleEvents.map((ev) => {
      const ownerId = ev.pollCreatorId || ev.createdBy;
      const ownerRole =
        ev.createdByRole ||
        ev.pollCreatorRole ||
        (ownerId ? ownerRoleMap.get(String(ownerId)) : "") ||
        "";
      return {
        ...ev,
        ownerRole,
        eventStart: ev.eventStart instanceof Date ? ev.eventStart.toISOString() : ev.eventStart,
        eventEnd: ev.eventEnd instanceof Date ? ev.eventEnd.toISOString() : ev.eventEnd || null,
        updatedAt: ev.updatedAt instanceof Date ? ev.updatedAt.toISOString() : ev.updatedAt || null,
        flagged: Boolean(ev.flagged),
        flagReason: ev.flagReason || "",
        flaggedByName: ev.flaggedByName || "",
      };
    });

    const upcoming = formatted.filter((ev) => new Date(ev.eventStart).getTime() >= now.getTime());
    res.json({ events: formatted, upcoming });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.put("/api/events/:id", auth, async (req, res) => {
  try {
    const result = await updateCalendarEventByOwner({
      eventId: req.params.id,
      userId: req.user.id,
      payload: req.body || {},
      getCalendarEventCollec,
      getPostCollec,
      getUserCollec,
      getNotifCollec,
      now: new Date(),
    });
    if (result.status !== 200) {
      return res.status(result.status).send(result.error);
    }
    return res.json({
      event: result.event,
      changed: result.changed,
      changedFields: result.changedFields,
      notificationCount: result.notificationCount,
    });
  } catch (err) {
    return res.status(500).send(err.message);
  }
});

app.patch("/api/events/:id/flag", auth, async (req, res) => {
  try {
    if (req.user.role !== "Admin") {
      return res.status(403).send("Admin access only.");
    }
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid event ID");
    }
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
    if (!reason) return res.status(400).send("A reason is required to flag an event");

    const eventId = new ObjectId(req.params.id);
    const calendarCollec = getCalendarEventCollec();
    const ev = await calendarCollec.findOne({ _id: eventId });
    if (!ev) return res.status(404).send("Event not found");

    const ownerId = ev.pollCreatorId || ev.createdBy;
    if (ownerId && String(ownerId) === String(req.user.id)) {
      return res.status(403).send("Faculty cannot flag their own events.");
    }
    let ownerRole = ev.createdByRole || ev.pollCreatorRole || "";
    if (!ownerRole && ownerId && ObjectId.isValid(ownerId)) {
      const ownerDoc = await getUserCollec().findOne(
        { _id: new ObjectId(ownerId) },
        { projection: { role: 1 } }
      );
      ownerRole = ownerDoc?.role || "";
    }
    if (ownerRole === "Faculty") {
      return res.status(403).send("Faculty events cannot be flagged.");
    }

    const flaggerUser = await getUserCollec().findOne(
      { _id: new ObjectId(req.user.id) },
      { projection: { fullname: 1 } }
    );
    const flaggedByName = flaggerUser?.fullname || "Faculty";
    const flaggedAt = new Date();

    await calendarCollec.updateOne(
      { _id: eventId },
      {
        $set: {
          flagged: true,
          flagReason: reason,
          flaggedBy: new ObjectId(req.user.id),
          flaggedByName,
          flaggedAt,
        },
      }
    );

    if (ownerId && ObjectId.isValid(ownerId)) {
      await createNotificationIfNotBlocked({
        recipientId: new ObjectId(ownerId),
        senderId: new ObjectId(req.user.id),
        senderName: flaggedByName,
        type: "event_flagged",
        eventId,
        eventTitle: ev.title || "Campus Event",
        flagReason: reason,
        status: "unread",
        createdAt: flaggedAt,
      });
    }

    return res.send({ message: "Event flagged successfully" });
  } catch (err) {
    return res.status(500).send(err.message);
  }
});

app.get("/admin/events", auth, requireAdmin, async (_req, res) => {
  try {
    const events = await getCalendarEventCollec()
      .find({})
      .sort({ createdAt: -1 })
      .toArray();
    events.sort((a, b) => (b.flagged ? 1 : 0) - (a.flagged ? 1 : 0));
    res.send(
      events.map((ev) => ({
        ...ev,
        eventStart: ev.eventStart instanceof Date ? ev.eventStart.toISOString() : ev.eventStart,
        eventEnd: ev.eventEnd instanceof Date ? ev.eventEnd.toISOString() : ev.eventEnd || null,
      }))
    );
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.delete("/api/events/:id", auth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid event ID");
    }
    const eventId = new ObjectId(req.params.id);
    const calendarCollec = getCalendarEventCollec();
    const ev = await calendarCollec.findOne({ _id: eventId });
    if (!ev) return res.status(404).send("Event not found");

    const isAdmin = req.user.role === "Admin";
    const ownerId = ev.pollCreatorId || ev.createdBy;
    const isOwner = Boolean(ownerId && String(ownerId) === String(req.user.id));
    if (!isOwner && !isAdmin) {
      return res.status(403).send("Only the event owner or admin can delete this event.");
    }

    await calendarCollec.deleteOne({ _id: eventId });

    const linkedPostIds = [ev.pollPostId, ev.announcementPostId].filter(
      (id) => id && ObjectId.isValid(id)
    ).map((id) => new ObjectId(id));
    if (linkedPostIds.length > 0) {
      await getPostCollec().deleteMany({ _id: { $in: linkedPostIds } });
      await getPollVoteCollec().deleteMany({ pollId: { $in: linkedPostIds } });
    }

    return res.send({ message: "Event removed" });
  } catch (err) {
    return res.status(500).send(err.message);
  }
});

app.get("/post/:id", auth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid post ID");
    }
    const [post] = await getPostCollec()
      .aggregate([
        {
          $match: {
            _id: new ObjectId(req.params.id),
            archived: { $ne: true },
          },
        },
        ...POST_MEDIA_PROJECTION_STAGES,
      ])
      .toArray();
    if (!post) return res.status(404).send("Post not found");
    if (!(await canViewPost(req.user.id, post))) {
      return res.status(403).send("Follow this private account to view this post.");
    }
    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (post.authorId && blockedSet.has(String(post.authorId))) {
      return res.status(403).send("Cannot view this post");
    }
    const filtered = preparePostList(filterBlockedComments([post], blockedSet))[0];
    res.json(filtered.poll ? serializePollPost(filtered, new Date()) : filtered);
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
    .aggregate([
      { $match: { _id: { $in: winningIds } } },
      ...POST_MEDIA_PROJECTION_STAGES,
    ])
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

  const blockedSet = currentUserId ? await getBlockedEitherWay(currentUserId) : new Set();
  const visibleTrending = blockedSet.size > 0
    ? trendingCandidates.filter((u) => u._id && !blockedSet.has(u._id.toString()))
    : trendingCandidates;

  const topCandidates = visibleTrending.slice(0, limit);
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
    const visiblePosts = await filterPostsForViewer(trendingPosts, req.user.id);
    res.send({ trendingPeople, trendingPosts: preparePostList(visiblePosts) });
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
    const visiblePosts = await filterPostsForViewer(posts, req.user.id);
    res.send(preparePostList(visiblePosts));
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

    const blockedSet = await getBlockedEitherWay(req.user.id);
    const blockedObjectIds = [...blockedSet]
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const matches = await userCollec
      .find(
        {
          _id: { $nin: [currentUserId, ...blockedObjectIds] },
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
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid post ID");
    }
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
    await getPollVoteCollec().deleteMany({ pollId: postId });
    await getCalendarEventCollec().deleteMany({
      $or: [{ pollPostId: postId }, { announcementPostId: postId }],
    });
    if (isAdmin) await getReportCollec().deleteMany({ postId });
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
    await getCalendarEventCollec().deleteMany({ announcementPostId: postId });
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
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid post ID");
    }
    const postId = new ObjectId(req.params.id);
    const userId = new ObjectId(req.user.id);

    const post = await postCollec.findOne(
      { _id: postId },
      { projection: { authorId: 1, likes: 1, likeEvents: 1 } }
    );
    if (!post) return res.status(404).send("Post not found");
    if (!(await canViewPost(req.user.id, post))) return res.status(403).send("Follow this private account to interact with its posts.");

    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (post.authorId && blockedSet.has(post.authorId.toString())) {
      return res.status(403).send("Cannot interact with this post");
    }

    const result = await togglePostLike({
      postCollec,
      notifCollec,
      userCollec,
      postId,
      userId,
      userIdStr: req.user.id,
      post,
      createNotificationIfNotBlocked,
    });

    res.send(result);
  } catch (err) {
    console.error("Error toggling post like:", err);
    res.status(500).send(err.message);
  }
});

app.patch("/post/:id/save", auth, async (req, res) => {
  try {
    const check = await ensurePostCanBeSaved(req.params.id, req.user.id);
    if (!check.ok) return res.status(check.status).send(check.message);

    const postId = check.postId;
    const userId = new ObjectId(req.user.id);
    const user = await getUserCollec().findOne(
      { _id: userId },
      { projection: { savedPostIds: 1, savedCollections: 1 } }
    );
    const wasSaved = (user?.savedPostIds || []).some((id) => String(id) === String(postId));
    const shouldSave =
      typeof req.body?.saved === "boolean" ? req.body.saved : !wasSaved;

    if (!shouldSave) {
      await getUserCollec().updateOne(
        { _id: userId },
        { $pull: { savedPostIds: { $in: [postId, postId.toString()] } } }
      );
      if (Array.isArray(user?.savedCollections) && user.savedCollections.length > 0) {
        await getUserCollec().updateOne(
          { _id: userId, savedCollections: { $exists: true, $type: "array" } },
          {
            $pull: {
              "savedCollections.$[].postIds": { $in: [postId, postId.toString()] },
            },
          }
        );
      }
    } else {
      await getUserCollec().updateOne(
        { _id: userId },
        { $addToSet: { savedPostIds: postId } }
      );
    }

    const payload = await getUserSavedCollectionsPayload(req.user.id);
    res.send({
      saved: shouldSave,
      ...payload,
    });
  } catch {
    res.status(500).send("Could not update the saved post.");
  }
});

app.post("/post/:id/comment", auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const userCollec = getUserCollec();
    const notifCollec = getNotifCollec();
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid post ID");
    }
    const postId = new ObjectId(req.params.id);

    const text = req.body.text?.trim();
    if (!text) return res.status(400).send("Comment text is required");

    const post = await postCollec.findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");
    if (!(await canViewPost(req.user.id, post))) return res.status(403).send("Follow this private account to interact with its posts.");

    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (post.authorId && blockedSet.has(post.authorId.toString())) {
      return res.status(403).send("Cannot interact with this post");
    }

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
      await createNotificationIfNotBlocked({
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
    if (!(await canViewPost(req.user.id, post))) return res.status(403).send("Follow this private account to interact with its posts.");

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
    const excludeMedia = req.query.includeMedia === "0";
    let posts = excludeMedia
      ? await postCollec
          .aggregate([
            { $sort: { createdAt: -1 } },
            {
              $addFields: {
                imageCount: { $cond: [{ $isArray: "$images" }, { $size: "$images" }, 0] },
                hasAuthorPhoto: {
                  $and: [
                    { $eq: [{ $type: "$authorPhoto" }, "string"] },
                    { $ne: ["$authorPhoto", ""] },
                  ],
                },
              },
            },
            { $project: { images: 0, authorPhoto: 0 } },
          ])
          .toArray()
      : await postCollec.find({}).sort({ createdAt: -1 }).toArray();
    const reports = await getReportCollec().find({ postId: { $in: posts.map((post) => post._id) }, status: "open" }).sort({ createdAt: -1 }).toArray();
    const reportsByPost = new Map();
    reports.forEach((report) => {
      const key = String(report.postId);
      reportsByPost.set(key, [...(reportsByPost.get(key) || []), report]);
    });
    posts = posts.map((post) => ({ ...post, reports: reportsByPost.get(String(post._id)) || [] }));
    posts.sort((a, b) => (b.flagged ? 1 : 0) - (a.flagged ? 1 : 0));
    res.send(posts);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/admin/posts/:id/media", auth, requireAdmin, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid post ID");
    }
    const post = await getPostCollec().findOne(
      { _id: new ObjectId(req.params.id) },
      { projection: { images: 1, authorPhoto: 1 } }
    );
    if (!post) return res.status(404).send("Post not found");
    res.send({
      _id: post._id,
      images: Array.isArray(post.images) ? post.images : [],
      authorPhoto: post.authorPhoto || "",
    });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/post/:id/report", auth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).send("Invalid post ID");
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
    if (reason.length < 5) return res.status(400).send("Please provide at least 5 characters describing the issue.");
    const postId = new ObjectId(req.params.id);
    const post = await getPostCollec().findOne({ _id: postId });
    if (!post) return res.status(404).send("Post not found");
    if (String(post.authorId) === req.user.id) return res.status(400).send("You cannot report your own post.");
    await getReportCollec().insertOne({ postId, reporterId: new ObjectId(req.user.id), reason, status: "open", createdAt: new Date() });
    res.status(201).send({ message: "Report sent to administrators for review." });
  } catch (err) {
    if (err.code === 11000) return res.status(409).send("You have already reported this post.");
    res.status(500).send("Could not submit the report.");
  }
});

app.patch("/post/:id/vote", auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid post ID");
    }
    const postId = new ObjectId(req.params.id);
    const userId = req.user.id;
    const optionIndex = Number(req.body?.optionIndex);

    const post = await postCollec.findOne({ _id: postId });
    if (!post || post.archived === true) return res.status(404).send("Post not found");
    if (!(await canViewPost(req.user.id, post))) return res.status(403).send("Follow this private account to interact with its posts.");

    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (post.authorId && blockedSet.has(post.authorId.toString())) {
      return res.status(403).send("Cannot interact with this post");
    }

    const now = new Date();
    const result = await castPollVote({
      post,
      userId,
      optionIndex,
      getPostCollec,
      getPollVoteCollec,
      now,
    });

    if (result.status !== 200) {
      return res.status(result.status).send(result.error);
    }

    res.send({ options: result.options, poll: result.poll });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/post/:id/close", auth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid post ID");
    }
    const postId = new ObjectId(req.params.id);
    const post = await getPostCollec().findOne({ _id: postId });
    if (!post || post.archived === true) {
      return res.status(404).send("Post not found");
    }
    const result = await closePollManually({
      post,
      userId: req.user.id,
      getPostCollec,
      getPollVoteCollec,
      getCalendarEventCollec,
      now: new Date(),
    });
    if (result.status !== 200) {
      return res.status(result.status).send(result.error);
    }
    return res.json({ post: result.post, calendarEvent: result.calendarEvent });
  } catch (err) {
    return res.status(500).send(err.message);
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

    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (blockedSet.has(req.params.targetUserId)) {
      return res.status(403).send("Cannot follow this user");
    }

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
    await createNotificationIfNotBlocked(newNotif);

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

    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (blockedSet.has(req.params.targetUserId)) {
      return res.status(403).send("Cannot accept follow request");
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
    await createNotificationIfNotBlocked({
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

    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (blockedSet.has(req.params.targetUserId)) {
      return res.status(403).send("Cannot follow this user");
    }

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
    await createNotificationIfNotBlocked({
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

    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (blockedSet.has(req.params.targetUserId)) {
      return res.status(403).send("Cannot reject follow request");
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

    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (blockedSet.has(req.params.targetUserId)) {
      return res.status(403).send("Cannot unfollow this user");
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

    if (req.user.id !== req.params.userId) {
      const blockedSet = await getBlockedEitherWay(req.user.id);
      if (blockedSet.has(req.params.userId)) {
        return res.status(404).send("User not found");
      }
    }

    const targetId = new ObjectId(req.params.userId);
    const follows = await followCollec.find({ followingId: targetId, status: "accepted" }).toArray();
    const followerIds = follows.map((f) => f.followerId);

    const followers = await userCollec
      .find({ _id: { $in: followerIds } }, { projection: { password: 0 } })
      .toArray();

    const blockedSet = await getBlockedEitherWay(req.user.id);
    const visibleFollowers = blockedSet.size > 0
      ? followers.filter((u) => u?._id && !blockedSet.has(u._id.toString()))
      : followers;

    res.send(visibleFollowers);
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

    if (req.user.id !== req.params.userId) {
      const blockedSet = await getBlockedEitherWay(req.user.id);
      if (blockedSet.has(req.params.userId)) {
        return res.status(404).send("User not found");
      }
    }

    const targetId = new ObjectId(req.params.userId);
    const follows = await followCollec.find({ followerId: targetId, status: "accepted" }).toArray();
    const followingIds = follows.map((f) => f.followingId);

    const following = await userCollec
      .find({ _id: { $in: followingIds } }, { projection: { password: 0 } })
      .toArray();

    const blockedSet = await getBlockedEitherWay(req.user.id);
    const visibleFollowing = blockedSet.size > 0
      ? following.filter((u) => u?._id && !blockedSet.has(u._id.toString()))
      : following;

    res.send(visibleFollowing);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get(["/users/:userId/posts", "/my/posts"], auth, async (req, res) => {
  try {
    const postCollec = getPostCollec();
    const targetUserId = req.params.userId || req.user.id;

    if (!ObjectId.isValid(targetUserId)) {
      return res.status(400).send("Invalid user ID");
    }

    const blockedSet = await getBlockedEitherWay(req.user.id);
    if (req.user.id !== targetUserId && blockedSet.has(targetUserId)) {
      return res.status(404).send("User not found");
    }

    const targetId = new ObjectId(targetUserId);
    const author = await getUserCollec().findOne({ _id: targetId }, { projection: { isPrivate: 1 } });
    if (!author) return res.status(404).send("User not found");
    if (!(await canViewUserPosts(req.user.id, { ...author, _id: targetId }))) return res.status(403).send("This account is private. Follow the account to see its posts.");
    const posts = await postCollec
      .aggregate([
        { $match: { authorId: targetId, archived: { $ne: true } } },
        { $sort: { createdAt: -1 } },
        ...POST_MEDIA_PROJECTION_STAGES,
      ])
      .toArray();

    res.send(preparePostList(filterBlockedComments(posts, blockedSet)));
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

    const blockedSet = await getBlockedEitherWay(req.user.id);
    const visibleNotifications = blockedSet.size > 0
      ? notifications.filter((n) => !n.senderId || !blockedSet.has(String(n.senderId)))
      : notifications;

    res.send(visibleNotifications);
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

    await createNotificationIfNotBlocked({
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

    if (req.user.role === "Faculty") {
      if (post.authorId && String(post.authorId) === String(req.user.id)) {
        return res.status(403).send("Faculty cannot flag their own posts or polls.");
      }
      let authorRole = post.authorRole || "";
      if (!authorRole && post.authorId && ObjectId.isValid(post.authorId)) {
        const authorUser = await userCollec.findOne(
          { _id: new ObjectId(post.authorId) },
          { projection: { role: 1 } }
        );
        authorRole = authorUser?.role || "";
      }
      if (authorRole === "Faculty") {
        return res.status(403).send("Faculty posts and polls cannot be flagged.");
      }
    }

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
      await createNotificationIfNotBlocked({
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

    if (req.user.role === "Faculty") {
      if (comment.authorId && String(comment.authorId) === String(req.user.id)) {
        return res.status(403).send("Faculty cannot flag their own comments.");
      }
      if (comment.authorId && ObjectId.isValid(comment.authorId)) {
        const commentAuthor = await userCollec.findOne(
          { _id: new ObjectId(comment.authorId) },
          { projection: { role: 1 } }
        );
        if (commentAuthor?.role === "Faculty") {
          return res.status(403).send("Faculty comments cannot be flagged.");
        }
      }
    }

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
      await createNotificationIfNotBlocked({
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
      .aggregate([
        { $match: { authorRole: "Student" } },
        { $sort: { flagged: -1, createdAt: -1 } },
        { $limit: 100 },
        ...POST_MEDIA_PROJECTION_STAGES,
      ])
      .toArray();

    const visiblePosts = await filterPostsForViewer(posts, req.user.id);
    res.send(preparePostList(visiblePosts));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/campus-chat/history", auth, async (req, res) => {
  try {
    const campusChatCollec = getCampusChatCollec();
    const blockedSet = await getBlockedEitherWay(req.user.id);
    const blockedObjectIds = [...blockedSet]
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));
    const filter = { senderRole: req.user.role || "Student" };
    if (blockedSet.size > 0) {
      filter.senderId = { $nin: [...blockedObjectIds, ...blockedSet] };
    }
    const messages = await campusChatCollec
      .find(filter, { projection: { senderPhoto: 0 } })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    res.send(messages.reverse());
  } catch (err) {
    res.status(500).send(err.message);
  }
});


app.post("/users/:userId/report", auth, async (req, res) => {
  try {
    const userCollec = getUserCollec();
    const reportCollec = getUserReportCollec();

    if (!ObjectId.isValid(req.params.userId)) {
      return res.status(400).send("Invalid user ID");
    }

    if (req.params.userId === req.user.id) {
      return res.status(400).send("You cannot report yourself");
    }

    const reportedObjId = new ObjectId(req.params.userId);
    const reporterObjId = new ObjectId(req.user.id);

    const reportedUser = await userCollec.findOne(
      { _id: reportedObjId },
      { projection: { role: 1 } }
    );
    if (!reportedUser) {
      return res.status(404).send("User not found");
    }
    if (req.user.role === "Student" && reportedUser.role !== "Student") {
      return res.status(403).send("Students can only report other students");
    }

    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!REPORT_REASONS.includes(reason)) {
      return res.status(400).send("Invalid report reason");
    }

    const description =
      typeof req.body?.description === "string" ? req.body.description.trim() : "";
    if (reason === "Other" && !description) {
      return res.status(400).send("Description is required when reason is Other");
    }
    if (description.length > 500) {
      return res.status(400).send("Description must be 500 characters or fewer");
    }

    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentCount = await reportCollec.countDocuments({
      reporterId: reporterObjId,
      createdAt: { $gte: oneDayAgo },
    });
    if (recentCount >= 5) {
      return res
        .status(429)
        .send("Daily report limit reached. You can submit up to 5 reports per day.");
    }

    const existingOpen = await reportCollec.findOne({
      reporterId: reporterObjId,
      reportedUserId: reportedObjId,
      status: "pending",
    });
    if (existingOpen) {
      return res.status(409).send("You already have an open report against this user");
    }

    const reportedRole = reportedUser.role || "Student";
    const reviewAuthority = ["Admin"];
    const createdAt = new Date();

    let insertResult;
    try {
      insertResult = await reportCollec.insertOne({
        reportedUserId: reportedObjId,
        reportedUserRole: reportedRole,
        reporterId: reporterObjId,
        reason,
        description,
        status: "pending",
        priority: "normal",
        reviewAuthority,
        reviewedBy: null,
        reviewedAt: null,
        reviewNotes: "",
        createdAt,
      });
    } catch (insertErr) {
      if (insertErr?.code === 11000) {
        return res.status(409).send("You already have an open report against this user");
      }
      throw insertErr;
    }

    const distinctReporters = await reportCollec.distinct("reporterId", {
      reportedUserId: reportedObjId,
      status: "pending",
    });
    const reportCount = distinctReporters.length;
    let priority = "normal";
    if (reportCount >= 3) {
      priority = "high";
      await reportCollec.updateMany(
        { reportedUserId: reportedObjId, status: "pending" },
        { $set: { priority: "high" } }
      );
    }

    try {
      const adminUser = await userCollec.findOne(
        { role: "Admin" },
        { projection: { _id: 1 } }
      );
      if (adminUser?._id) {
        await createNotificationIfNotBlocked({
          recipientId: adminUser._id,
          senderId: reporterObjId,
          type: "user_reported",
          reportId: insertResult.insertedId,
          reportedUserId: reportedObjId,
          reason,
          reportCount,
          highPriority: false,
          status: "unread",
          createdAt: new Date(),
        });

        if (reportCount >= 3) {
          const guardRes = await userCollec.updateOne(
            { _id: reportedObjId, reportHighPriorityNotifiedAt: { $exists: false } },
            { $set: { reportHighPriorityNotifiedAt: new Date() } }
          );
          if (guardRes.modifiedCount === 1) {
            await createNotificationIfNotBlocked({
              recipientId: adminUser._id,
              senderId: reporterObjId,
              type: "user_reported",
              reportId: insertResult.insertedId,
              reportedUserId: reportedObjId,
              reason,
              reportCount,
              highPriority: true,
              status: "unread",
              createdAt: new Date(),
            });
          }
        }
      }
    } catch (notifErr) {
      console.error("Failed to create user_reported notification:", notifErr);
    }

    res.status(201).send({
      message: "Report submitted successfully",
      report: {
        _id: insertResult.insertedId,
        reportedUserId: reportedObjId,
        reason,
        description,
        status: "pending",
        priority,
        reportCount,
        reviewAuthority,
        createdAt,
      },
    });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/reports", auth, requireFacultyOrAdmin, async (req, res) => {
  try {
    const reportCollec = getUserReportCollec();
    const userCollec = getUserCollec();
    const filter = { reviewAuthority: req.user.role };
    if (req.query.status) {
      filter.status = req.query.status;
    }

    const reports = await reportCollec
      .find(filter, { projection: { reporterId: 0 } })
      .sort({ createdAt: -1 })
      .toArray();

    if (reports.length === 0) {
      return res.send([]);
    }

    const reportedUserObjIds = [
      ...new Map(
        reports
          .filter((r) => r.reportedUserId)
          .map((r) => {
            const key = String(r.reportedUserId);
            const val = ObjectId.isValid(key) ? new ObjectId(key) : r.reportedUserId;
            return [key, val];
          })
      ).values(),
    ];

    const [reportedUsers, pendingReports] = await Promise.all([
      userCollec
        .find(
          { _id: { $in: reportedUserObjIds } },
          { projection: { fullname: 1, fullName: 1, profilePhoto: 1, role: 1 } }
        )
        .toArray(),
      reportCollec
        .find(
          { reportedUserId: { $in: reportedUserObjIds }, status: "pending" },
          { projection: { reportedUserId: 1, reporterId: 1 } }
        )
        .toArray(),
    ]);

    const userMap = new Map();
    for (const u of reportedUsers) {
      if (u?._id) userMap.set(String(u._id), u);
    }

    const openReportersMap = new Map();
    for (const pr of pendingReports) {
      if (!pr?.reportedUserId || !pr?.reporterId) continue;
      const targetKey = String(pr.reportedUserId);
      if (!openReportersMap.has(targetKey)) openReportersMap.set(targetKey, new Set());
      openReportersMap.get(targetKey).add(String(pr.reporterId));
    }

    const enriched = reports.map((r) => {
      const targetKey = String(r.reportedUserId);
      const u = userMap.get(targetKey);
      const openReporterCount = openReportersMap.get(targetKey)?.size || 0;
      const highPriority = openReporterCount >= 3;
      return {
        ...r,
        reportedUserRole: u?.role || r.reportedUserRole || "Student",
        reportedUser: u
          ? {
            _id: u._id,
            fullname: u.fullname || u.fullName || "Campus User",
            profilePhoto: u.profilePhoto || "",
          }
          : {
            _id: r.reportedUserId,
            fullname: "Campus User",
            profilePhoto: "",
          },
        openReporterCount,
        highPriority,
      };
    });

    enriched.sort(
      (a, b) =>
        (b.highPriority ? 1 : 0) - (a.highPriority ? 1 : 0) ||
        (a.priority === "high" ? 0 : 1) - (b.priority === "high" ? 0 : 1)
    );
    res.send(enriched);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.patch("/reports/:reportId/review", auth, requireFacultyOrAdmin, async (req, res) => {
  try {
    const reportCollec = getUserReportCollec();
    const userCollec = getUserCollec();
    if (!ObjectId.isValid(req.params.reportId)) {
      return res.status(400).send("Invalid report ID");
    }

    const reportId = new ObjectId(req.params.reportId);
    const report = await reportCollec.findOne({ _id: reportId });
    if (!report) {
      return res.status(404).send("Report not found");
    }

    if (!Array.isArray(report.reviewAuthority) || !report.reviewAuthority.includes(req.user.role)) {
      return res.status(403).send("Not authorized to review this report");
    }

    const action = typeof req.body?.action === "string" ? req.body.action.trim() : "";
    const legacyStatus = typeof req.body?.status === "string" ? req.body.status.trim() : "";

    let nextStatus = "";
    if (action) {
      if (action === "dismiss") nextStatus = "dismissed";
      else if (action === "resolve") nextStatus = "resolved";
      else if (action === "suspend") nextStatus = "resolved";
      else return res.status(400).send("Invalid review action");
    } else if (["resolved", "dismissed", "reviewed"].includes(legacyStatus)) {
      nextStatus = legacyStatus;
    } else {
      return res.status(400).send("Invalid review status");
    }

    const reviewNotes =
      typeof req.body?.reviewNotes === "string" ? req.body.reviewNotes.trim().slice(0, 500) : "";

    const reviewedAt = new Date();
    const reviewedBy = new ObjectId(req.user.id);
    const targetUserId = ObjectId.isValid(String(report.reportedUserId))
      ? new ObjectId(String(report.reportedUserId))
      : report.reportedUserId;

    if (action === "suspend") {
      if (req.user.role !== "Admin") {
        return res.status(403).send("Only Admin can suspend accounts");
      }

      const targetUser = await userCollec.findOne(
        { _id: targetUserId },
        { projection: { role: 1 } }
      );
      if (!targetUser) {
        return res.status(404).send("Reported user not found");
      }
      if (targetUser.role !== "Student") {
        return res.status(403).send("Only Student accounts can be suspended");
      }

      await userCollec.updateOne(
        { _id: targetUserId },
        {
          $set: { accountStatus: "suspended" },
          $unset: { reportHighPriorityNotifiedAt: "" },
        }
      );

      await reportCollec.updateMany(
        { reportedUserId: targetUserId, status: "pending" },
        {
          $set: {
            status: "resolved",
            actionTaken: "suspended",
            reviewedBy,
            reviewedAt,
            ...(reviewNotes ? { reviewNotes } : {}),
          },
        }
      );

      try {
        invalidateLiveDigest();
      } catch (e) {
        console.error("[CampusPulse] Invalidation error:", e);
      }

      return res.send({
        message: "Student account suspended and pending reports resolved",
        report: {
          _id: reportId,
          status: "resolved",
          actionTaken: "suspended",
          reviewedBy,
          reviewedAt,
          reviewNotes,
        },
      });
    }

    await reportCollec.updateOne(
      { _id: reportId },
      {
        $set: {
          status: nextStatus,
          reviewedBy,
          reviewedAt,
          reviewNotes,
        },
      }
    );

    const remainingPending = await reportCollec.countDocuments({
      reportedUserId: targetUserId,
      status: "pending",
    });
    if (remainingPending === 0) {
      await userCollec.updateOne(
        { _id: targetUserId },
        { $unset: { reportHighPriorityNotifiedAt: "" } }
      );
    }

    res.send({
      message: "Report updated successfully",
      report: {
        _id: reportId,
        status: nextStatus,
        reviewedBy,
        reviewedAt,
        reviewNotes,
      },
    });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

const storyStorage =
  process.env.STORY_STORAGE === "disk"
    ? createDiskStoryStorage()
    : createGridFsStoryStorage(getDb);
app.use(
  "/stories",
  createStoriesRouter({
    auth,
    getUserCollec,
    getFollowCollec,
    getStoryCollec,
    getStoryViewCollec,
    getStoryLikeCollec,
    getStoryCommentCollec,
    getNotifCollec,
    getBlockedEitherWay,
    createNotificationIfNotBlocked,
    storage: storyStorage,
  })
);

app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) {
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return res.status(status).send(err.code === "LIMIT_FILE_SIZE" ? "Image is larger than the upload limit." : "Too many uploaded files.");
  }
  return res.status(err.status || 500).send(err.status ? err.message : "Request could not be processed.");
});

connectDB()
  .then(() => {
    const port = Number(process.env.PORT || 3000);
    server.listen(port, () => {
      console.log(`Server running on ${port}`);
      startDigestScheduler(digestDataAccess);
      startStoryCleanupScheduler({
        getStoryCollec,
        getStoryViewCollec,
        getStoryLikeCollec,
        getStoryCommentCollec,
        storage: storyStorage,
      });
      startExpiredPollCleanupScheduler({
        getPostCollec,
        getPollVoteCollec,
        getCalendarEventCollec,
      });
    });
  })
  .catch((err) => {
    console.error("Failed to connect to MongoDB:", err.message);
    process.exit(1);
  });