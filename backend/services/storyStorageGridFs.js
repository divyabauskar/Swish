const path = require("path");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { GridFSBucket } = require("mongodb");
const { MIME_TO_EXTENSION } = require("../config/storyConfig");

function createGridFsStoryStorage(getDb, { bucketName = "storyMedia", createBucket } = {}) {
  const bucket = () =>
    createBucket ? createBucket() : new GridFSBucket(getDb(), { bucketName });

  function resolveKey(storageKey) {
    if (typeof storageKey !== "string" || !storageKey) {
      throw new Error("Invalid story storage key.");
    }
    const cleanName = path.basename(storageKey);
    if (cleanName !== storageKey || cleanName.includes("..")) {
      throw new Error("Unsafe story storage key.");
    }
    return cleanName;
  }

  function notFound(storageKey) {
    const err = new Error(`Story media "${storageKey}" is not available.`);
    err.code = "ENOENT";
    return err;
  }

  async function findFile(storageKey) {
    const files = await bucket()
      .find({ filename: resolveKey(storageKey) })
      .sort({ uploadDate: -1 })
      .limit(1)
      .toArray();
    return files[0] || null;
  }

  async function ensureDir() {
    // nothing to create for GridFS (kept for interface compatibility)
  }

  async function saveWithKey(storageKey, mimeType, buffer) {
    const key = resolveKey(storageKey);
    await deleteMedia(key);
    await pipeline(
      Readable.from([buffer]),
      bucket().openUploadStream(key, { metadata: { mimeType: mimeType || null } })
    );
    return { storageKey: key, fileSize: buffer.length };
  }

  async function saveMedia(storyId, mimeType, buffer) {
    const ext = MIME_TO_EXTENSION[mimeType] || ".bin";
    const safeId = String(storyId).replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId) throw new Error("Invalid story identifier for media storage.");
    return saveWithKey(`${safeId}${ext}`, mimeType, buffer);
  }

  async function statMedia(storageKey) {
    const file = await findFile(storageKey);
    if (!file) throw notFound(storageKey);
    return { size: file.length };
  }

  function createReadStream(storageKey, options = {}) {
    const opts = {};
    if (Number.isInteger(options.start)) opts.start = options.start;
    if (Number.isInteger(options.end)) opts.end = options.end + 1; // GridFS end is exclusive
    return bucket().openDownloadStreamByName(resolveKey(storageKey), opts);
  }

  async function deleteMedia(storageKey) {
    if (!storageKey) return false;
    const files = await bucket()
      .find({ filename: resolveKey(storageKey) })
      .toArray();
    for (const file of files) {
      await bucket().delete(file._id);
    }
    return files.length > 0;
  }

  async function copyMedia(sourceStorageKey, destStoryId, mimeType) {
    const source = await findFile(sourceStorageKey);
    if (!source) throw notFound(sourceStorageKey);
    const ext = MIME_TO_EXTENSION[mimeType] || path.extname(sourceStorageKey) || ".bin";
    const safeId = String(destStoryId).replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId) throw new Error("Invalid story identifier for media copy.");
    const destKey = resolveKey(`${safeId}${ext}`);
    await deleteMedia(destKey);
    await pipeline(
      bucket().openDownloadStream(source._id),
      bucket().openUploadStream(destKey, { metadata: { mimeType: mimeType || null } })
    );
    return { storageKey: destKey, fileSize: source.length };
  }

  return {
    uploadDir: null,
    ensureDir,
    saveMedia,
    saveWithKey,
    statMedia,
    createReadStream,
    deleteMedia,
    copyMedia,
  };
}

module.exports = { createGridFsStoryStorage };
