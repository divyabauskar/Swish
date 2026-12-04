const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  MAX_COLLECTION_NAME_LENGTH,
  normalizeCollectionName,
  hasDuplicateCollectionName,
  buildCollectionMeta,
  buildSavedCollectionsPayload,
} = require("../services/savedCollections");

describe("savedCollections helpers", () => {
  it("validates and trims collection names", () => {
    assert.deepEqual(normalizeCollectionName("  Food  "), {
      valid: true,
      name: "Food",
    });
    assert.equal(normalizeCollectionName("   ").valid, false);
    assert.equal(normalizeCollectionName(null).valid, false);
    assert.equal(
      normalizeCollectionName("a".repeat(MAX_COLLECTION_NAME_LENGTH + 1)).valid,
      false
    );
  });

  it("detects duplicate names case-insensitively while honoring excludeId", () => {
    const collections = [
      { _id: "c1", name: "Food" },
      { _id: "c2", name: "Campus Events" },
    ];
    assert.equal(hasDuplicateCollectionName(collections, "food"), true);
    assert.equal(hasDuplicateCollectionName(collections, "Food", "c1"), false);
    assert.equal(hasDuplicateCollectionName(collections, "Notes"), false);
  });

  it("builds collection metadata sorted newest-first with up to 4 cover images", () => {
    const posts = [
      { _id: "p1", images: ["img1.jpg"], caption: "First", createdAt: "2026-01-01T10:00:00Z" },
      { _id: "p2", images: ["img2.jpg"], caption: "Second", createdAt: "2026-01-02T10:00:00Z" },
      { _id: "p3", images: ["img3.jpg"], caption: "Third", createdAt: "2026-01-03T10:00:00Z" },
      { _id: "p4", images: ["img4.jpg"], caption: "Fourth", createdAt: "2026-01-04T10:00:00Z" },
      { _id: "p5", images: ["img5.jpg"], caption: "Fifth", createdAt: "2026-01-05T10:00:00Z" },
    ];
    const visibleMap = new Map(posts.map((p) => [p._id, p]));
    const meta = buildCollectionMeta("c1", "Highlights", ["p1", "p2", "p2", "p3", "p4", "p5", "missing"], visibleMap);

    assert.equal(meta.postCount, 5);
    assert.deepEqual(meta.postIds, ["p5", "p4", "p3", "p2", "p1"]);
    assert.deepEqual(meta.coverImages, ["img5.jpg", "img4.jpg", "img3.jpg", "img2.jpg"]);
    assert.equal(meta.coverText, "");
  });

  it("uses coverText fallback when collection posts have no images", () => {
    const visibleMap = new Map([
      ["p1", { _id: "p1", images: [], caption: "Exam schedule update", createdAt: "2026-01-01T10:00:00Z" }],
    ]);
    const meta = buildCollectionMeta("c1", "Notes", ["p1"], visibleMap);
    assert.deepEqual(meta.coverImages, []);
    assert.equal(meta.coverText, "Exam schedule update");
  });

  it("builds All saved posts alongside separate collections", () => {
    const user = {
      savedPostIds: ["p1", "p2", "p3"],
      savedCollections: [
        { _id: "col1", name: "Food", postIds: ["p2"] },
        { _id: "col2", name: "Empty", postIds: [] },
      ],
    };
    const visiblePosts = [
      { _id: "p1", images: ["a.jpg"], createdAt: "2026-01-01T00:00:00Z" },
      { _id: "p2", images: ["b.jpg"], createdAt: "2026-01-02T00:00:00Z" },
      { _id: "p3", images: [], caption: "Text only", createdAt: "2026-01-03T00:00:00Z" },
    ];

    const payload = buildSavedCollectionsPayload(user, visiblePosts);
    assert.equal(payload.allSaved._id, "all");
    assert.equal(payload.allSaved.name, "All saved posts");
    assert.equal(payload.allSaved.postCount, 3);
    assert.deepEqual(payload.savedPostIds, ["p3", "p2", "p1"]);
    assert.equal(payload.collections.length, 2);
    assert.equal(payload.collections[0].name, "Food");
    assert.equal(payload.collections[0].postCount, 1);
    assert.deepEqual(payload.collections[0].coverImages, ["b.jpg"]);
    assert.equal(payload.collections[1].name, "Empty");
    assert.equal(payload.collections[1].postCount, 0);
  });

  it("derives lightweight image cover URLs from imageCount when images are projected out", () => {
    const visibleMap = new Map([
      ["p1", { _id: "p1", imageCount: 2, caption: "Photo post", createdAt: "2026-01-02T00:00:00Z" }],
      ["p2", { _id: "p2", imageCount: 0, caption: "Text post", createdAt: "2026-01-01T00:00:00Z" }],
    ]);
    const meta = buildCollectionMeta("c1", "Photos", ["p1", "p2"], visibleMap);
    assert.deepEqual(meta.coverImages, ["/post/p1/image/0"]);
    assert.equal(meta.coverText, "");
  });
});
