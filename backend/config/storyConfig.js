const path = require("path");

function positiveIntEnv(name, fallback) {
  const parsed = Number.parseInt(process.env[name] || "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const STORY_TTL_HOURS = positiveIntEnv("STORY_TTL_HOURS", 24);
const STORY_TTL_MS = STORY_TTL_HOURS * 60 * 60 * 1000;
const STORY_MAX_IMAGE_BYTES = positiveIntEnv("STORY_MAX_IMAGE_BYTES", 5 * 1024 * 1024);
const STORY_MAX_VIDEO_BYTES = positiveIntEnv("STORY_MAX_VIDEO_BYTES", 25 * 1024 * 1024);
const STORY_MAX_VIDEO_DURATION_SEC = positiveIntEnv("STORY_MAX_VIDEO_DURATION_SEC", 30);
const STORY_IMAGE_DURATION_MS = positiveIntEnv("STORY_IMAGE_DURATION_MS", 5000);
const STORY_MAX_CAPTION_LENGTH = positiveIntEnv("STORY_MAX_CAPTION_LENGTH", 300);
const STORY_MAX_COMMENT_LENGTH = positiveIntEnv("STORY_MAX_COMMENT_LENGTH", 300);
const STORY_ARCHIVE_PAGE_LIMIT = positiveIntEnv("STORY_ARCHIVE_PAGE_LIMIT", 24);
// 0 disables automatic purging so owners keep expired stories in their Archive.
const rawRetention = Number.parseInt(process.env.STORY_ARCHIVE_RETENTION_DAYS || "0", 10);
const STORY_ARCHIVE_RETENTION_DAYS =
  Number.isInteger(rawRetention) && rawRetention > 0 ? rawRetention : 0;
const STORY_CLEANUP_CRON = process.env.STORY_CLEANUP_CRON || "*/15 * * * *";
const STORY_UPLOAD_DIR = process.env.STORY_UPLOAD_DIR
  ? path.resolve(process.env.STORY_UPLOAD_DIR)
  : path.resolve(__dirname, "../uploads/stories");

const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

const ALLOWED_VIDEO_MIMES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

const MIME_TO_EXTENSION = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
};

function getClientStoryConfig(overrides = {}) {
  return {
    ttlHours: overrides.STORY_TTL_HOURS ?? STORY_TTL_HOURS,
    maxImageBytes: overrides.STORY_MAX_IMAGE_BYTES ?? STORY_MAX_IMAGE_BYTES,
    maxVideoBytes: overrides.STORY_MAX_VIDEO_BYTES ?? STORY_MAX_VIDEO_BYTES,
    maxVideoDurationSec:
      overrides.STORY_MAX_VIDEO_DURATION_SEC ?? STORY_MAX_VIDEO_DURATION_SEC,
    imageDurationMs: overrides.STORY_IMAGE_DURATION_MS ?? STORY_IMAGE_DURATION_MS,
    maxCaptionLength:
      overrides.STORY_MAX_CAPTION_LENGTH ?? STORY_MAX_CAPTION_LENGTH,
    maxCommentLength:
      overrides.STORY_MAX_COMMENT_LENGTH ?? STORY_MAX_COMMENT_LENGTH,
  };
}

module.exports = {
  STORY_TTL_HOURS,
  STORY_TTL_MS,
  STORY_MAX_IMAGE_BYTES,
  STORY_MAX_VIDEO_BYTES,
  STORY_MAX_VIDEO_DURATION_SEC,
  STORY_IMAGE_DURATION_MS,
  STORY_MAX_CAPTION_LENGTH,
  STORY_MAX_COMMENT_LENGTH,
  STORY_ARCHIVE_PAGE_LIMIT,
  STORY_ARCHIVE_RETENTION_DAYS,
  STORY_CLEANUP_CRON,
  STORY_UPLOAD_DIR,
  ALLOWED_IMAGE_MIMES,
  ALLOWED_VIDEO_MIMES,
  MIME_TO_EXTENSION,
  getClientStoryConfig,
};
