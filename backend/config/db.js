const { MongoClient } = require("mongodb");
require("dotenv").config();

const client = new MongoClient(process.env.MONGO_URL, {
  maxPoolSize: 20,
  minPoolSize: 2,
  maxIdleTimeMS: 60_000,
  serverSelectionTimeoutMS: 10_000,
  connectTimeoutMS: 10_000,
});
let db;
async function connectDB() {
  await client.connect();
  db = client.db("Swish");
  console.log("MongoDB connected successfully");

  await db.collection("posts").createIndex({ createdAt: -1 });
  await db.collection("posts").createIndex({ createdAt: -1, _id: -1 });
  await db.collection("posts").createIndex({ authorId: 1, createdAt: -1, _id: -1 });
  await db.collection("posts").createIndex({ archived: 1, poll: 1, createdAt: -1, _id: -1 });
  await db.collection("posts").createIndex({ likes: 1, createdAt: -1 });
  await db.collection("posts").createIndex({ archived: 1, "poll.question": 1, createdAt: -1, _id: -1 });
  await db.collection("posts").createIndex({ "poll.deadline": 1, "poll.closed": 1 });
  await db.collection("pollVotes").createIndex({ pollId: 1, userId: 1 }, { unique: true });
  await db.collection("calendarEvents").createIndex(
    { pollPostId: 1 },
    { unique: true, partialFilterExpression: { pollPostId: { $exists: true } } }
  );
  await db.collection("calendarEvents").createIndex(
    { announcementPostId: 1 },
    { unique: true, partialFilterExpression: { announcementPostId: { $exists: true } } }
  );
  await db.collection("calendarEvents").createIndex({ eventStart: 1 });
  await db.collection("follows").createIndex({ followerId: 1, followingId: 1 }, { unique: true });
  await db.collection("follows").createIndex({ followingId: 1, status: 1 });
  await db.collection("follows").createIndex({ followerId: 1, status: 1 });
  await db.collection("notifications").createIndex({ recipientId: 1, createdAt: -1 });
  await db.collection("notifications").createIndex(
    { recipientId: 1, eventId: 1, editRevision: 1 },
    { unique: true, partialFilterExpression: { type: "event_updated" } }
  );
  await db.collection("campusGroups").createIndex({ "members.userId": 1, updatedAt: -1 });
  await db.collection("campusGroupMessages").createIndex({ groupId: 1, createdAt: -1 });
  await db.collection("campusMessages").createIndex({ createdAt: -1 });
  await db.collection("confessions").createIndex({ createdAt: -1 });

  // post reports (teammate's feature, unchanged)
  await db.collection("reports").createIndex({ postId: 1, reporterId: 1 }, { unique: true });
  await db.collection("reports").createIndex({ status: 1, createdAt: -1 });

  // block + user reports (separate collection so the two never clash)
  await db.collection("users").createIndex({ blockedUserIds: 1 });
  await db.collection("userReports").createIndex(
    { reporterId: 1, reportedUserId: 1 },
    {
      unique: true,
      partialFilterExpression: { status: "pending" },
    }
  );
  await db.collection("userReports").createIndex({ reporterId: 1, createdAt: -1 });
  await db.collection("userReports").createIndex({ reportedUserId: 1, status: 1 });
  await db.collection("stories").createIndex({ userId: 1, expiresAt: 1, createdAt: 1 });
  await db.collection("stories").createIndex({ userId: 1, createdAt: -1 });
  await db.collection("stories").createIndex({ expiresAt: 1 });
  await db.collection("storyViews").createIndex({ storyId: 1, viewerId: 1 }, { unique: true });
  await db.collection("storyViews").createIndex({ storyId: 1, viewedAt: -1 });
  await db.collection("storyLikes").createIndex({ storyId: 1, userId: 1 }, { unique: true });
  await db.collection("storyLikes").createIndex({ userId: 1, createdAt: -1 });
  await db.collection("storyComments").createIndex({ storyId: 1, createdAt: 1 });
  await db.collection("storyComments").createIndex({ userId: 1, createdAt: -1 });
  await db.collection("storyComments").createIndex(
    { storyId: 1, userId: 1, clientRequestId: 1 },
    {
      unique: true,
      partialFilterExpression: { clientRequestId: { $type: "string" } },
    }
  );
}

function getUserCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("users");
}

async function pingDB() {
  if (!db) throw new Error("Database not connected yet");
  return db.command({ ping: 1 });
}

function getPostCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("posts");
}

function getFollowCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("follows");
}

function getNotifCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("notifications");
}

function getCampusChatCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("campusMessages");
}

function getCampusGroupCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("campusGroups");
}

function getCampusGroupMessageCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("campusGroupMessages");
}

function getConfessionCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("confessions");
}

function getDigestCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("digests");
}

// post reports (teammate's)
function getReportCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("reports");
}

// user reports (yours)
function getUserReportCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("userReports");
}

function getStoryCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("stories");
}

function getStoryViewCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("storyViews");
}

function getStoryLikeCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("storyLikes");
}

function getDb() {
  if (!db) throw new Error("Database not connected yet");
  return db;
}

function getStoryCommentCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("storyComments");
}

function getPollVoteCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("pollVotes");
}

function getCalendarEventCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("calendarEvents");
}

module.exports = {
  connectDB,
  pingDB,
  getDb,
  getUserCollec,
  getPostCollec,
  getFollowCollec,
  getNotifCollec,
  getCampusChatCollec,
  getCampusGroupCollec,
  getCampusGroupMessageCollec,
  getConfessionCollec,
  getDigestCollec,
  getReportCollec,
  getUserReportCollec,
  getStoryCollec,
  getStoryViewCollec,
  getStoryLikeCollec,
  getStoryCommentCollec,
  getPollVoteCollec,
  getCalendarEventCollec,
};
