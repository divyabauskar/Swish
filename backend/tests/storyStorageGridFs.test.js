const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { Readable, Writable } = require("node:stream");
const { ObjectId } = require("mongodb");

const { createGridFsStoryStorage } = require("../services/storyStorageGridFs");

function createFakeGridFsBucket() {
  const files = [];

  function sliceBuffer(buf, { start, end } = {}) {
    const s = Number.isInteger(start) ? Math.max(0, start) : 0;
    const e = Number.isInteger(end) ? Math.min(buf.length, end) : buf.length; // GridFS exclusive end
    return buf.subarray(s, e);
  }

  return {
    _files: files,
    find(query = {}) {
      let result = files.filter((f) => {
        if (query.filename !== undefined) return f.filename === query.filename;
        return true;
      });
      const cursor = {
        sort(spec = {}) {
          const [[field, dir]] = Object.entries(spec);
          if (field) {
            result = [...result].sort((a, b) =>
              a[field] < b[field] ? -dir : a[field] > b[field] ? dir : 0
            );
          }
          return cursor;
        },
        limit(n) {
          result = result.slice(0, n);
          return cursor;
        },
        async toArray() {
          return result.map((f) => ({ ...f }));
        },
      };
      return cursor;
    },
    async delete(id) {
      const idx = files.findIndex((f) => String(f._id) === String(id));
      if (idx >= 0) files.splice(idx, 1);
    },
    openUploadStream(filename, options = {}) {
      const chunks = [];
      return new Writable({
        write(chunk, _encoding, callback) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          callback();
        },
        final(callback) {
          const data = Buffer.concat(chunks);
          files.push({
            _id: new ObjectId(),
            filename,
            length: data.length,
            uploadDate: new Date(),
            metadata: options.metadata || null,
            data,
          });
          callback();
        },
      });
    },
    openDownloadStream(id, options = {}) {
      const file = files.find((f) => String(f._id) === String(id));
      if (!file) {
        const err = new Error(`FileNotFound: ${id}`);
        err.code = "ENOENT";
        return Readable.from(
          (async function* () {
            throw err;
          })()
        );
      }
      return Readable.from([sliceBuffer(file.data, options)]);
    },
    openDownloadStreamByName(filename, options = {}) {
      const matching = files
        .filter((f) => f.filename === filename)
        .sort((a, b) => a.uploadDate - b.uploadDate);
      const file = matching[matching.length - 1];
      if (!file) {
        const err = new Error(`FileNotFound: ${filename}`);
        err.code = "ENOENT";
        return Readable.from(
          (async function* () {
            throw err;
          })()
        );
      }
      return Readable.from([sliceBuffer(file.data, options)]);
    },
  };
}

async function readAll(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

describe("storyStorageGridFs driver", () => {
  let fakeBucket;
  let storage;

  beforeEach(() => {
    fakeBucket = createFakeGridFsBucket();
    storage = createGridFsStoryStorage(() => null, {
      createBucket: () => fakeBucket,
    });
  });

  it("saves Buffer media and returns exact storageKey and statMedia size", async () => {
    const res = await storage.saveMedia("abc123", "image/jpeg", Buffer.from("0123456789"));
    assert.deepEqual(res, { storageKey: "abc123.jpg", fileSize: 10 });

    const stat = await storage.statMedia("abc123.jpg");
    assert.deepEqual(stat, { size: 10 });
  });

  it("reads full media and inclusive byte ranges accurately", async () => {
    await storage.saveMedia("abc123", "image/jpeg", Buffer.from("0123456789"));

    const full = await readAll(storage.createReadStream("abc123.jpg"));
    assert.equal(full.toString("utf8"), "0123456789");

    const ranged = await readAll(storage.createReadStream("abc123.jpg", { start: 2, end: 4 }));
    assert.equal(ranged.toString("utf8"), "234");
  });

  it("copies binary Buffer media cleanly under a new storyId", async () => {
    const originalBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    await storage.saveMedia("abc123", "image/jpeg", originalBytes);

    const copied = await storage.copyMedia("abc123.jpg", "newid9", "image/jpeg");
    assert.deepEqual(copied, { storageKey: "newid9.jpg", fileSize: originalBytes.length });

    const readCopy = await readAll(storage.createReadStream("newid9.jpg"));
    assert.equal(Buffer.compare(readCopy, originalBytes), 0);
  });

  it("replaces an existing key so only one file exists and newest content wins", async () => {
    await storage.saveMedia("abc123", "image/jpeg", Buffer.from("first-version"));
    await storage.saveMedia("abc123", "image/jpeg", Buffer.from("second-version"));

    assert.equal(fakeBucket._files.length, 1);
    const content = await readAll(storage.createReadStream("abc123.jpg"));
    assert.equal(content.toString("utf8"), "second-version");
  });

  it("deleteMedia returns true on first delete and false on repeat delete", async () => {
    await storage.saveMedia("abc123", "image/jpeg", Buffer.from("0123456789"));
    assert.equal(await storage.deleteMedia("abc123.jpg"), true);
    assert.equal(await storage.deleteMedia("abc123.jpg"), false);
  });

  it("throws ENOENT for missing keys on statMedia and copyMedia", async () => {
    await assert.rejects(() => storage.statMedia("missing.jpg"), (err) => err.code === "ENOENT");
    await assert.rejects(
      () => storage.copyMedia("missing.jpg", "newid9", "image/jpeg"),
      (err) => err.code === "ENOENT"
    );
  });

  it("rejects path traversal storage keys", async () => {
    await assert.rejects(() => storage.statMedia("../x"), /Unsafe story storage key/);
    await assert.rejects(() => storage.statMedia("a/b.jpg"), /Unsafe story storage key/);
    await assert.rejects(() => storage.saveWithKey("../x", "image/jpeg", Buffer.from("1234")), /Unsafe story storage key/);
  });
});
