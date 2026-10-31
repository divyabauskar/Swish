const { MongoClient } = require("mongodb");
const { isDigestOperational } = require("./digestConfig");
require("dotenv").config();

const client = new MongoClient(process.env.MONGO_URL);
let db;
async function connectDB() {
  await client.connect();
  db = client.db("Swish");
  console.log("MongoDB connected successfully");

  await db.collection("posts").createIndex({ createdAt: -1 });
  await db.collection("follows").createIndex({ followerId: 1, followingId: 1 }, { unique: true });
  await db.collection("follows").createIndex({ followingId: 1, status: 1 });
  await db.collection("follows").createIndex({ followerId: 1, status: 1 });
  await db.collection("notifications").createIndex({ recipientId: 1, createdAt: -1 });

  const digestStatus = isDigestOperational();
  if (digestStatus.operational) {
    await db.collection("posts").createIndex({ createdAt: -1, flagged: 1, archived: 1 });
    await db.collection("digests").createIndex({ weekKey: 1 }, { unique: true });
    await db.collection("digests").createIndex({ windowStart: -1 });
  }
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

function getConfessionCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("confessions");
}

function getDigestCollec() {
  if (!db) throw new Error("Database not connected yet");
  return db.collection("digests");
}

module.exports = { connectDB, getUserCollec, getPostCollec, getFollowCollec, getNotifCollec, getConfessionCollec, getDigestCollec };





 