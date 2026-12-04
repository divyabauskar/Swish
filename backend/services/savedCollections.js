const MAX_COLLECTION_NAME_LENGTH = 50;

/**
 * Validate and normalize a saved collection name.
 */
function normalizeCollectionName(rawName) {
  if (typeof rawName !== "string") {
    return { valid: false, error: "Collection name is required." };
  }
  const name = rawName.trim();
  if (!name) {
    return { valid: false, error: "Collection name cannot be empty." };
  }
  if (name.length > MAX_COLLECTION_NAME_LENGTH) {
    return {
      valid: false,
      error: `Collection name must be ${MAX_COLLECTION_NAME_LENGTH} characters or fewer.`,
    };
  }
  return { valid: true, name };
}

/**
 * Check if another collection already uses the given name (case-insensitive).
 */
function hasDuplicateCollectionName(collections, candidateName, excludeId = null) {
  const target = candidateName.trim().toLowerCase();
  return (collections || []).some((col) => {
    if (excludeId && String(col._id) === String(excludeId)) return false;
    return String(col.name || "").trim().toLowerCase() === target;
  });
}

/**
 * Build summary metadata (count, cover images, fallback text) for a saved collection.
 */
function buildCollectionMeta(id, name, rawPostIds, visiblePostMap, extra = {}) {
  const seen = new Set();
  const posts = [];

  for (const rawId of rawPostIds || []) {
    const key = String(rawId);
    if (seen.has(key)) continue;
    seen.add(key);
    const post = visiblePostMap.get(key);
    if (post) posts.push(post);
  }

  posts.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

  const coverImages = [];
  for (const post of posts) {
    if (Array.isArray(post.images) && post.images[0]) {
      coverImages.push(post.images[0]);
      if (coverImages.length >= 4) break;
    } else if (Number.isInteger(post.imageCount) && post.imageCount > 0 && post._id) {
      coverImages.push(`/post/${post._id}/image/0`);
      if (coverImages.length >= 4) break;
    }
  }

  const coverText =
    coverImages.length === 0 && posts[0]
      ? posts[0].caption || posts[0].poll?.question || "Saved post"
      : "";

  return {
    _id: String(id),
    name,
    postIds: posts.map((p) => String(p._id)),
    postCount: posts.length,
    coverImages,
    coverText,
    ...extra,
  };
}

/**
 * Build the complete saved collections payload containing "All saved posts" and custom collections.
 */
function buildSavedCollectionsPayload(user, visiblePosts) {
  const visiblePostMap = new Map(
    (visiblePosts || []).map((post) => [String(post._id), post])
  );

  const allSaved = buildCollectionMeta(
    "all",
    "All saved posts",
    user?.savedPostIds || [],
    visiblePostMap
  );

  const collections = (user?.savedCollections || []).map((col) =>
    buildCollectionMeta(col._id, col.name, col.postIds || [], visiblePostMap, {
      createdAt: col.createdAt || null,
      updatedAt: col.updatedAt || null,
    })
  );

  return {
    savedPostIds: allSaved.postIds,
    allSaved,
    collections,
  };
}

module.exports = {
  MAX_COLLECTION_NAME_LENGTH,
  normalizeCollectionName,
  hasDuplicateCollectionName,
  buildCollectionMeta,
  buildSavedCollectionsPayload,
};
