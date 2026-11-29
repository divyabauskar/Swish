const { MongoClient } = require("mongodb");
require("dotenv").config();

const client = new MongoClient(process.env.MONGO_URL);
let db;
async function connectDB() {
  await client.connect();
  db = client.db("Swish");
  console.log("MongoDB connected successfully");

  await db.collection("posts").createIndex({ createdAt: -1 });
  await db.collection("posts").createIndex({ createdAt: -1, _id: -1 });
  await db.collection("follows").createIndex({ followerId: 1, followingId: 1 }, { unique: true });
  await db.collection("follows").createIndex({ followingId: 1, status: 1 });
  await db.collection("follows").createIndex({ followerId: 1, status: 1 });
  await db.collection("notifications").createIndex({ recipientId: 1, createdAt: -1 });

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
}

function getUserCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("users");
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

module.exports = {
  connectDB,
  getUserCollec,
  getPostCollec,
  getFollowCollec,
  getNotifCollec,
  getCampusChatCollec,
  getConfessionCollec,
  getDigestCollec,
  getReportCollec,
  getUserReportCollec,
};