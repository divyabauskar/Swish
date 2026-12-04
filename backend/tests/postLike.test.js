const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const { buildLikeArrayNormalization, togglePostLike } = require("../services/postLike");

function matchesIn(val, list) {
  return list.some((item) => String(item) === String(val));
}

function createFakePostCollection(initialDoc) {
  let doc = { ...initialDoc };

  function matchesFilter(filter) {
    if (filter._id && String(doc._id) !== String(filter._id)) return false;
    if (filter.likes?.$in) {
      if (!Array.isArray(doc.likes)) return false;
      if (!doc.likes.some((id) => matchesIn(id, filter.likes.$in))) return false;
    }
    if (filter.likes?.$nin) {
      if (Array.isArray(doc.likes) && doc.likes.some((id) => matchesIn(id, filter.likes.$nin))) {
        return false;
      }
    }
    return true;
  }

  function applyUpdate(update) {
    if (update.$set) {
      Object.assign(doc, update.$set);
    }
    if (update.$pull) {
      if (update.$pull.likes?.$in) {
        if (!Array.isArray(doc.likes)) throw new Error("Cannot apply $pull to a non-array value");
        doc.likes = doc.likes.filter((id) => !matchesIn(id, update.$pull.likes.$in));
      }
      if (update.$pull.likeEvents?.user?.$in) {
        if (doc.likeEvents !== undefined) {
          if (!Array.isArray(doc.likeEvents)) throw new Error("Cannot apply $pull to a non-array value");
          doc.likeEvents = doc.likeEvents.filter(
            (ev) => !matchesIn(ev?.user, update.$pull.likeEvents.user.$in)
          );
        }
      }
    }
    if (update.$addToSet?.likes !== undefined) {
      if (doc.likes === undefined) doc.likes = [];
      if (!Array.isArray(doc.likes)) throw new Error("Cannot apply $addToSet to non-array field");
      if (!doc.likes.some((id) => String(id) === String(update.$addToSet.likes))) {
        doc.likes.push(update.$addToSet.likes);
      }
    }
    if (update.$push?.likeEvents !== undefined) {
      if (doc.likeEvents === undefined) doc.likeEvents = [];
      if (!Array.isArray(doc.likeEvents)) throw new Error("Cannot apply $push to non-array field");
      doc.likeEvents.push(update.$push.likeEvents);
    }
  }

  return {
    getDoc: () => doc,
    async updateOne(filter, update) {
      if (!matchesFilter(filter)) return { modifiedCount: 0 };
      applyUpdate(update);
      return { modifiedCount: 1 };
    },
    async findOne(filter) {
      return matchesFilter(filter) ? { ...doc } : null;
    },
    async findOneAndUpdate(filter, update) {
      if (!matchesFilter(filter)) return null;
      applyUpdate(update);
      return { ...doc };
    },
  };
}

describe("postLike service", () => {
  it("normalizes null likes and likeEvents fields before updating", () => {
    assert.equal(buildLikeArrayNormalization({ likes: [], likeEvents: [] }), null);
    assert.deepEqual(buildLikeArrayNormalization({ likes: null, likeEvents: null }), {
      $set: { likes: [], likeEvents: [] },
    });
  });

  it("likes a new post, records likeEvent, and notifies the author", async () => {
    const postId = new ObjectId();
    const authorId = new ObjectId();
    const userId = new ObjectId();
    const postCollec = createFakePostCollection({ _id: postId, authorId });
    const deletedNotifs = [];
    const createdNotifs = [];

    const result = await togglePostLike({
      postCollec,
      notifCollec: { deleteMany: async (q) => deletedNotifs.push(q) },
      userCollec: { findOne: async () => ({ fullname: "Alex", profilePhoto: "" }) },
      postId,
      userId,
      userIdStr: userId.toString(),
      post: postCollec.getDoc(),
      createNotificationIfNotBlocked: async (n) => createdNotifs.push(n),
    });

    assert.deepEqual(result, { liked: true, likeCount: 1 });
    assert.equal(postCollec.getDoc().likes.length, 1);
    assert.equal(postCollec.getDoc().likeEvents.length, 1);
    assert.equal(createdNotifs.length, 1);
    assert.equal(createdNotifs[0].type, "like");
    assert.equal(deletedNotifs.length, 0);
  });

  it("unlikes a legacy post with string user IDs in likes and likeEvents", async () => {
    const postId = new ObjectId();
    const authorId = new ObjectId();
    const userId = new ObjectId();
    const userIdStr = userId.toString();
    const postCollec = createFakePostCollection({
      _id: postId,
      authorId,
      likes: [userIdStr],
      likeEvents: [{ user: userIdStr, at: new Date() }],
    });
    const deletedNotifs = [];

    const result = await togglePostLike({
      postCollec,
      notifCollec: { deleteMany: async (q) => deletedNotifs.push(q) },
      userCollec: { findOne: async () => null },
      postId,
      userId,
      userIdStr,
      post: postCollec.getDoc(),
      createNotificationIfNotBlocked: async () => {},
    });

    assert.deepEqual(result, { liked: false, likeCount: 0 });
    assert.deepEqual(postCollec.getDoc().likes, []);
    assert.deepEqual(postCollec.getDoc().likeEvents, []);
    assert.equal(deletedNotifs.length, 1);
  });

  it("handles posts where likes and likeEvents are null without throwing", async () => {
    const postId = new ObjectId();
    const userId = new ObjectId();
    const postCollec = createFakePostCollection({
      _id: postId,
      authorId: userId,
      likes: null,
      likeEvents: null,
    });
    const createdNotifs = [];

    const result = await togglePostLike({
      postCollec,
      notifCollec: { deleteMany: async () => {} },
      userCollec: { findOne: async () => ({ fullname: "Self" }) },
      postId,
      userId,
      userIdStr: userId.toString(),
      post: postCollec.getDoc(),
      createNotificationIfNotBlocked: async (n) => createdNotifs.push(n),
    });

    assert.deepEqual(result, { liked: true, likeCount: 1 });
    assert.equal(createdNotifs.length, 0);
  });
});
