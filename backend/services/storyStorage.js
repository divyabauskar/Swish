const fs = require("fs");
const path = require("path");
const {
  STORY_UPLOAD_DIR,
  ALLOWED_IMAGE_MIMES,
  ALLOWED_VIDEO_MIMES,
  MIME_TO_EXTENSION,
} = require("../config/storyConfig");

const MP4_BRANDS = new Set([
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "mp41",
  "mp42",
  "avc1",
  "m4v ",
  "M4V ",
  "M4A ",
  "MSNV",
  "mp71",
  "3gp4",
  "3gp5",
  "3gp6",
  "qt  ",
]);

/**
 * Inspect magic bytes of an uploaded media buffer to verify its true container/image format.
 * Returns normalized MIME info or null when unsupported.
 */
function detectMediaSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mediaType: "image", mimeType: "image/jpeg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { mediaType: "image", mimeType: "image/png" };
  }

  // GIF87a / GIF89a
  const gifHeader = buffer.subarray(0, 6).toString("ascii");
  if (gifHeader === "GIF87a" || gifHeader === "GIF89a") {
    return { mediaType: "image", mimeType: "image/gif" };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mediaType: "image", mimeType: "image/webp" };
  }

  // WebM / Matroska EBML header: 1A 45 DF A3
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    const headerSample = buffer.subarray(0, Math.min(buffer.length, 64)).toString("latin1").toLowerCase();
    if (headerSample.includes("webm") || headerSample.includes("matroska")) {
      return { mediaType: "video", mimeType: "video/webm" };
    }
    return { mediaType: "video", mimeType: "video/webm" };
  }

  // ISO Base Media File Format (MP4 / QuickTime MOV): box type "ftyp" at offset 4
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    if (brand === "qt  ") {
      return { mediaType: "video", mimeType: "video/quicktime" };
    }
    if (MP4_BRANDS.has(brand) || /^[a-zA-Z0-9 _]{4}$/.test(brand)) {
      return { mediaType: "video", mimeType: "video/mp4" };
    }
  }

  return null;
}

/**
 * Validate uploaded buffer against declared MIME type and magic-byte signature.
 */
function validateUploadedStoryMedia(buffer, declaredMime) {
  const mime = typeof declaredMime === "string" ? declaredMime.toLowerCase().trim() : "";
  if (!ALLOWED_IMAGE_MIMES.has(mime) && !ALLOWED_VIDEO_MIMES.has(mime)) {
    return { valid: false, error: "Unsupported story media format." };
  }

  const detected = detectMediaSignature(buffer);
  if (!detected) {
    return { valid: false, error: "Invalid or corrupted image/video file." };
  }

  const expectedMediaType = ALLOWED_IMAGE_MIMES.has(mime) ? "image" : "video";
  if (detected.mediaType !== expectedMediaType) {
    return { valid: false, error: "File contents do not match the selected media type." };
  }

  // Allow MP4/MOV ISO-BMFF family interop while enforcing exact match for image/webm types.
  const isoBmffTypes = new Set(["video/mp4", "video/quicktime"]);
  const mimeMatches =
    detected.mimeType === mime ||
    (isoBmffTypes.has(detected.mimeType) && isoBmffTypes.has(mime));

  if (!mimeMatches) {
    return { valid: false, error: "File contents do not match its declared MIME type." };
  }

  const resolvedMime = detected.mimeType === "video/quicktime" && mime === "video/mp4"
    ? "video/mp4"
    : detected.mimeType;

  return {
    valid: true,
    mediaType: detected.mediaType,
    mimeType: resolvedMime,
  };
}

/**
 * Best-effort duration extraction from ISO-BMFF (MP4/MOV) `moov` -> `mvhd` atom.
 * Returns duration in seconds, or null if not parseable.
 */
function extractIsoBmffDurationSec(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;

  function findBox(start, end, targetType) {
    let offset = start;
    while (offset + 8 <= end) {
      let boxSize = buffer.readUInt32BE(offset);
      const boxType = buffer.subarray(offset + 4, offset + 8).toString("ascii");
      let headerSize = 8;

      if (boxSize === 1) {
        if (offset + 16 > end) break;
        const hi = buffer.readUInt32BE(offset + 8);
        const lo = buffer.readUInt32BE(offset + 12);
        boxSize = hi * 0x100000000 + lo;
        headerSize = 16;
      } else if (boxSize === 0) {
        boxSize = end - offset;
      }

      if (boxSize < headerSize || offset + boxSize > end) break;
      if (boxType === targetType) {
        return { start: offset + headerSize, end: offset + boxSize };
      }
      offset += boxSize;
    }
    return null;
  }

  const moov = findBox(0, buffer.length, "moov");
  if (!moov) return null;

  const mvhd = findBox(moov.start, moov.end, "mvhd");
  if (!mvhd || mvhd.start + 20 > mvhd.end) return null;

  const version = buffer.readUInt8(mvhd.start);
  if (version === 0) {
    if (mvhd.start + 20 > mvhd.end) return null;
    const timescale = buffer.readUInt32BE(mvhd.start + 12);
    const duration = buffer.readUInt32BE(mvhd.start + 16);
    if (timescale > 0 && duration > 0) {
      return Number((duration / timescale).toFixed(2));
    }
  } else if (version === 1) {
    if (mvhd.start + 32 > mvhd.end) return null;
    const timescale = buffer.readUInt32BE(mvhd.start + 20);
    const durHi = buffer.readUInt32BE(mvhd.start + 24);
    const durLo = buffer.readUInt32BE(mvhd.start + 28);
    const duration = durHi * 0x100000000 + durLo;
    if (timescale > 0 && duration > 0) {
      return Number((duration / timescale).toFixed(2));
    }
  }

  return null;
}

/**
 * Create a local-disk media storage driver scoped safely to `uploadDir`.
 */
function createDiskStoryStorage(uploadDir = STORY_UPLOAD_DIR) {
  const resolvedBase = path.resolve(uploadDir);

  function resolveSafePath(storageKey) {
    if (typeof storageKey !== "string" || !storageKey) {
      throw new Error("Invalid story storage key.");
    }
    const cleanName = path.basename(storageKey);
    if (cleanName !== storageKey || cleanName.includes("..")) {
      throw new Error("Unsafe story storage key.");
    }
    const target = path.resolve(resolvedBase, cleanName);
    if (!target.startsWith(resolvedBase + path.sep)) {
      throw new Error("Resolved story media path escaped base directory.");
    }
    return target;
  }

  async function ensureDir() {
    await fs.promises.mkdir(resolvedBase, { recursive: true });
  }

  async function saveMedia(storyId, mimeType, buffer) {
    await ensureDir();
    const ext = MIME_TO_EXTENSION[mimeType] || ".bin";
    const safeId = String(storyId).replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId) throw new Error("Invalid story identifier for media storage.");
    const storageKey = `${safeId}${ext}`;
    const targetPath = resolveSafePath(storageKey);
    await fs.promises.writeFile(targetPath, buffer);
    return {
      storageKey,
      fileSize: buffer.length,
    };
  }

  async function statMedia(storageKey) {
    const targetPath = resolveSafePath(storageKey);
    return fs.promises.stat(targetPath);
  }

  function createReadStream(storageKey, options = {}) {
    const targetPath = resolveSafePath(storageKey);
    return fs.createReadStream(targetPath, options);
  }

  async function deleteMedia(storageKey) {
    if (!storageKey) return false;
    try {
      const targetPath = resolveSafePath(storageKey);
      await fs.promises.unlink(targetPath);
      return true;
    } catch (err) {
      if (err && err.code === "ENOENT") return false;
      throw err;
    }
  }

  async function copyMedia(sourceStorageKey, destStoryId, mimeType) {
    await ensureDir();
    const srcPath = resolveSafePath(sourceStorageKey);
    const ext = MIME_TO_EXTENSION[mimeType] || path.extname(sourceStorageKey) || ".bin";
    const safeId = String(destStoryId).replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId) throw new Error("Invalid story identifier for media copy.");
    const destKey = `${safeId}${ext}`;
    const destPath = resolveSafePath(destKey);
    await fs.promises.copyFile(srcPath, destPath);
    const stat = await fs.promises.stat(destPath);
    return {
      storageKey: destKey,
      fileSize: stat.size,
    };
  }

  return {
    uploadDir: resolvedBase,
    ensureDir,
    saveMedia,
    statMedia,
    createReadStream,
    deleteMedia,
    copyMedia,
  };
}

module.exports = {
  detectMediaSignature,
  validateUploadedStoryMedia,
  extractIsoBmffDurationSec,
  createDiskStoryStorage,
};
