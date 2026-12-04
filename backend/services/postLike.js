function buildLikeArrayNormalization(post) {
  if (!post || typeof post !== "object") return null;
  const setFields = {};
  if (post.likes !== undefined && !Array.isArray(post.likes)) {
    setFields.likes = [];
  }
  if (post.likeEvents !== undefined && !Array.isArray(post.likeEvents)) {
    setFields.likeEvents = [];
  }
  return Object.keys(setFields).length > 0 ? { $set: setFields } : null;
}

async function togglePostLike({
  postCollec,
  notifCollec,
  userCollec,
  postId,
  userId,
  userIdStr,
  post,
  createNotificationIfNotBlocked,
}) {
  const userIdValues = userIdStr && String(userId) !== userIdStr ? [userId, userIdStr] : [userId];
  const normalization = buildLikeArrayNormalization(post);
  if (normalization) {
    await postCollec.updateOne({ _id: postId }, normalization);
  }

  const unlikeResult = await postCollec.findOneAndUpdate(
    { _id: postId, likes: { $in: userIdValues } },
    {
      $pull: {
        likes: { $in: userIdValues },
        likeEvents: { user: { $in: userIdValues } },
      },
    },
    { projection: { likes: 1 }, returnDocument: "after", includeResultMetadata: false }
  );

  if (unlikeResult) {
    if (post.authorId) {
      await notifCollec.deleteMany({
        recipientId: { $in: [post.authorId, String(post.authorId)] },
        senderId: { $in: userIdValues },
        type: "like",
        postId: { $in: [postId, String(postId)] },
      });
    }
    return {
      liked: false,
      likeCount: Array.isArray(unlikeResult.likes) ? unlikeResult.likes.length : 0,
    };
  }

  const likeResult = await postCollec.findOneAndUpdate(
    { _id: postId, likes: { $nin: userIdValues } },
    {
      $addToSet: { likes: userId },
      $push: { likeEvents: { user: userId, at: new Date() } },
    },
    { projection: { likes: 1 }, returnDocument: "after", includeResultMetadata: false }
  );

  const updated = likeResult || (await postCollec.findOne({ _id: postId }, { projection: { likes: 1 } }));
  const postAuthorIdStr = post.authorId ? String(post.authorId) : "";

  if (likeResult && postAuthorIdStr && postAuthorIdStr !== userIdStr) {
    const actorUser = await userCollec.findOne(
      { _id: userId },
      { projection: { fullname: 1, profilePhoto: 1 } }
    );
    await createNotificationIfNotBlocked({
      recipientId: post.authorId,
      senderId: userId,
      senderName: actorUser?.fullname || "Campus User",
      senderPhoto: actorUser?.profilePhoto || "",
      type: "like",
      postId,
      status: "unread",
      createdAt: new Date(),
    });
  }

  return {
    liked: true,
    likeCount: Array.isArray(updated?.likes) ? updated.likes.length : 0,
  };
}

module.exports = {
  buildLikeArrayNormalization,
  togglePostLike,
};
