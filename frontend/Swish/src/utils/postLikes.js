export function isPostLikedByUser(likes, userId) {
  if (!Array.isArray(likes) || !userId) return false;
  const target = String(userId);
  return likes.some((entry) => {
    if (!entry) return false;
    const raw = typeof entry === 'object' && entry._id ? entry._id : entry;
    return String(raw) === target;
  });
}

export function updateLikesArray(likes, userId, liked) {
  const current = Array.isArray(likes) ? likes : [];
  if (!userId) return current;
  const target = String(userId);
  const filtered = current.filter((entry) => {
    if (!entry) return false;
    const raw = typeof entry === 'object' && entry._id ? entry._id : entry;
    return String(raw) !== target;
  });
  return liked ? [...filtered, target] : filtered;
}

export function resolveMediaUrl(url, apiBaseUrl) {
  if (!url || typeof url !== 'string') return '';
  if (url.startsWith('/') && apiBaseUrl) {
    return `${apiBaseUrl}${url}`;
  }
  return url;
}

export function getAuthorAvatarUrl(post, apiBaseUrl) {
  if (!post) return '';
  if (post.authorPhoto) {
    return resolveMediaUrl(post.authorPhoto, apiBaseUrl);
  }
  if (post.hasAuthorPhoto && post.authorId && apiBaseUrl) {
    return `${apiBaseUrl}/users/${post.authorId}/avatar`;
  }
  return '';
}

export function getPostImageUrls(post, apiBaseUrl) {
  if (!post) return [];
  if (Array.isArray(post.imageUrls) && post.imageUrls.length > 0) {
    return post.imageUrls.map((url) => resolveMediaUrl(url, apiBaseUrl));
  }
  return Array.isArray(post.images) ? post.images : [];
}
