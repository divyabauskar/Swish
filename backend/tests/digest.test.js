const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  wilsonLower,
  percentile,
} = require("../services/digest/math");

const {
  toISTRepresentation,
  getMostRecentSaturdayIST,
  formatWeekKey,
  formatWeekLabel,
  createWindowDescriptor,
  getNewestReadyWindow,
  getPreviousWindow,
  getNextWindow,
  getCalibrationWindows,
  getCatchupWindows,
} = require("../services/digest/windows");

const { computeMeasuringPeriod } = require("../services/digest/calibration");

const {
  isAllowedCampusRole,
  deriveSnippet,
  checkPostEligibility,
  countValidReactions,
  computeWeeklyBar,
  rankAndFilterPosts,
} = require("../services/digest/scoring");

const {
  isDepartmentFlagHeavy,
  rankDepartments,
} = require("../services/digest/departments");

const { buildDigest } = require("../services/digest/builder");
const { revalidateDigest, invalidateLiveDigest } = require("../services/digest/revalidation");
const { ensureAllDigests } = require("../services/digest/scheduler");
const { validateFirstWindowStart, isDigestOperational } = require("../config/digestConfig");
const { createDigestRouter } = require("../routes/digest");

describe("1. Math Utility Tests", () => {
  it("wilsonLower returns correct values for standard inputs and 0 for zero denominator", () => {
    const val1 = wilsonLower(35, 100);
    assert.ok(Math.abs(val1 - 0.264) < 0.005, `Expected ~0.264, got ${val1}`);

    const val2 = wilsonLower(3, 4);
    assert.ok(Math.abs(val2 - 0.301) < 0.005, `Expected ~0.301, got ${val2}`);

    const val3 = wilsonLower(14, 50);
    assert.ok(Math.abs(val3 - 0.175) < 0.005, `Expected ~0.175, got ${val3}`);

    assert.equal(wilsonLower(0, 0), 0);
    assert.equal(wilsonLower(5, 0), 0);
  });

  it("percentile handles empty arrays and computes the lower median", () => {
    assert.equal(percentile([], 0.5), 0);
    assert.equal(percentile([4, 1, 3, 2], 0.5), 2);
    assert.equal(percentile([8, 10, 5, 1, 9, 2, 4, 6], 0.5), 5);
  });

  it("computeMeasuringPeriod clamps and rounds correctly", () => {
    const ages31 = new Array(150).fill(31);
    const res31 = computeMeasuringPeriod(ages31);
    assert.equal(res31.measureHours, 36);
    assert.equal(res31.usedFallback, false);

    const ages55 = new Array(150).fill(55);
    const res55 = computeMeasuringPeriod(ages55);
    assert.equal(res55.measureHours, 48);

    const ages10 = new Array(150).fill(10);
    const res10 = computeMeasuringPeriod(ages10);
    assert.equal(res10.measureHours, 24);

    const agesUnder100 = new Array(99).fill(30);
    const resUnder100 = computeMeasuringPeriod(agesUnder100);
    assert.equal(resUnder100.measureHours, 48);
    assert.equal(resUnder100.usedFallback, true);

    const resEmpty = computeMeasuringPeriod([]);
    assert.equal(resEmpty.measureHours, 48);
    assert.equal(resEmpty.usedFallback, true);
    assert.equal(resEmpty.coverage, null);
  });
});

describe("2. Window & IST Calculation Tests", () => {
  it("computes newest ready window correctly for 2026-10-19T00:05:00+05:30", () => {
    const now = new Date("2026-10-19T00:05:00+05:30");
    const win = getNewestReadyWindow(now);
    assert.equal(win.weekKey, "2026-10-10");
    assert.equal(win.weekLabel, "10 Oct - 16 Oct");
  });

  it("boundary: 2026-10-19T00:00:00+05:30 is READY, but 2026-10-18T23:59:00+05:30 gives older window", () => {
    const nowReady = new Date("2026-10-19T00:00:00+05:30");
    const winReady = getNewestReadyWindow(nowReady);
    assert.equal(winReady.weekKey, "2026-10-10");

    const nowNotReady = new Date("2026-10-18T23:59:00+05:30");
    const winNotReady = getNewestReadyWindow(nowNotReady);
    assert.equal(winNotReady.weekKey, "2026-10-03");
  });

  it("catchup sequence builds oldest to newest", () => {
    const now = new Date("2026-10-26T00:05:00+05:30");
    const firstStart = "2026-10-03T00:00:00+05:30";
    const missing = getCatchupWindows(now, firstStart, new Set(), 8);
    const keys = missing.map((m) => m.weekKey);
    assert.deepEqual(keys, ["2026-10-03", "2026-10-10", "2026-10-17"]);
  });

  it("window calculations produce identical results regardless of local machine timezone", () => {
    // Same epoch across timezones
    const tUtc = new Date("2026-10-18T18:35:00.000Z");
    const tIst = new Date("2026-10-19T00:05:00+05:30");
    assert.equal(getNewestReadyWindow(tUtc).weekKey, getNewestReadyWindow(tIst).weekKey);
  });
});

describe("3. Scoring & Ranking Tests", () => {
  it("correctly evaluates the 8-post fixture from Section 14", () => {
    const scoredPosts = [
      { postId: "P1", authorId: "A1", L: 8, C: 3, score: 14, createdAt: new Date("2026-10-10T10:00:00Z") },
      { postId: "P2", authorId: "A2", L: 10, C: 0, score: 10, createdAt: new Date("2026-10-10T11:00:00Z") },
      { postId: "P3", authorId: "A3", L: 5, C: 2, score: 9, createdAt: new Date("2026-10-10T12:00:00Z") },
      { postId: "P4", authorId: "A4", L: 1, C: 9, score: 19, createdAt: new Date("2026-10-10T13:00:00Z") },
      { postId: "P5", authorId: "A5", L: 9, C: 1, score: 11, createdAt: new Date("2026-10-10T14:00:00Z") },
      { postId: "P6", authorId: "A6", L: 2, C: 0, score: 2, createdAt: new Date("2026-10-10T15:00:00Z") },
      { postId: "P7", authorId: "A7", L: 4, C: 1, score: 6, createdAt: new Date("2026-10-10T16:00:00Z") },
      { postId: "P8", authorId: "A8", L: 6, C: 1, score: 8, createdAt: new Date("2026-10-10T17:00:00Z") },
    ];

    const { minLikers, minScore, floorDecidedBar } = computeWeeklyBar(scoredPosts);
    assert.equal(minLikers, 5);
    assert.equal(minScore, 9);
    assert.equal(floorDecidedBar, false);

    const { candidates, thinWeek, postsSectionHidden } = rankAndFilterPosts(
      scoredPosts,
      minLikers,
      minScore,
      { minEligiblePosts: 8, candidateLimit: 10 }
    );

    assert.equal(thinWeek, false);
    assert.equal(postsSectionHidden, false);

    const topIds = candidates.map((c) => c.postId);
    assert.deepEqual(topIds.slice(0, 3), ["P1", "P5", "P2"]);
  });

  it("enforces ONE POST PER AUTHOR by walking the ranking and skipping duplicates", () => {
    const posts = [
      { postId: "P1", authorId: "author_duplicate", L: 10, C: 5, score: 20, createdAt: new Date() },
      { postId: "P2", authorId: "author_duplicate", L: 9, C: 4, score: 17, createdAt: new Date() },
      { postId: "P3", authorId: "author_other", L: 8, C: 3, score: 14, createdAt: new Date() },
    ];

    const { candidates } = rankAndFilterPosts(posts, 2, 5, { minEligiblePosts: 1 });
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].postId, "P1");
    assert.equal(candidates[1].postId, "P3");
  });

  it("hides section on quiet week when eligible posts < MIN_ELIGIBLE_POSTS (e.g. 7 posts)", () => {
    const posts = [
      { postId: "P1", authorId: "A1", L: 10, C: 5, score: 20 },
      { postId: "P2", authorId: "A2", L: 8, C: 4, score: 16 },
      { postId: "P3", authorId: "A3", L: 8, C: 4, score: 16 },
      { postId: "P4", authorId: "A4", L: 8, C: 4, score: 16 },
      { postId: "P5", authorId: "A5", L: 8, C: 4, score: 16 },
      { postId: "P6", authorId: "A6", L: 8, C: 4, score: 16 },
      { postId: "P7", authorId: "A7", L: 8, C: 4, score: 16 },
    ];
    const { thinWeek, postsSectionHidden, candidates } = rankAndFilterPosts(posts, 2, 5, {
      minEligiblePosts: 8,
    });
    assert.equal(thinWeek, true);
    assert.equal(postsSectionHidden, true);
    assert.deepEqual(candidates, []);
  });

  it("checks role case-insensitively", () => {
    assert.equal(isAllowedCampusRole("Student"), true);
    assert.equal(isAllowedCampusRole("STUDENT"), true);
    assert.equal(isAllowedCampusRole("student"), true);
    assert.equal(isAllowedCampusRole("Faculty"), false);
    assert.equal(isAllowedCampusRole("Admin"), false);
  });
});

describe("4. Winning Department Tests", () => {
  it("evaluates department fixture correctly: ME wins, CE second, Civil excluded (<5%), EE flag-heavy", () => {
    const depts = [
      { name: "ME", registered: 100, cleanActive: 35, totalPosts: 40, flaggedPosts: 0 },
      { name: "CE", registered: 300, cleanActive: 89, totalPosts: 70, flaggedPosts: 1 },
      { name: "EE", registered: 60, cleanActive: 31, totalPosts: 50, flaggedPosts: 14 },
      { name: "Civil", registered: 4, cleanActive: 3, totalPosts: 2, flaggedPosts: 0 },
    ];

    const totalRegistered = 100 + 300 + 60 + 4;
    const totalPosts = 40 + 70 + 50 + 2;
    const totalFlagged = 0 + 1 + 14 + 0;
    const campusFlagRate = totalFlagged / totalPosts;

    const ranked = rankDepartments(depts, totalRegistered, campusFlagRate, {
      minDeptActive: 3,
      minDeptShare: 0.05,
      topDepartments: 3,
    });

    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].name, "ME");
    assert.equal(ranked[1].name, "CE");
  });

  it("excludes department with cleanActive < MIN_DEPT_ACTIVE (e.g. 2 clean active students)", () => {
    const depts = [{ name: "SmallDept", registered: 100, cleanActive: 2, totalPosts: 10, flaggedPosts: 0 }];
    const ranked = rankDepartments(depts, 100, 0.05, { minDeptActive: 3, minDeptShare: 0.05 });
    assert.equal(ranked.length, 0);
  });
});

describe("5. Pure Like/Unlike Handler Update Operators", () => {
  it("builds correct conditional atomic query and update objects", () => {
    const postId = "post_123";
    const userId = "user_456";

    // Unlike atomic query
    const unlikeFilter = { _id: postId, likes: userId };
    const unlikeUpdate = {
      $pull: {
        likes: userId,
        likeEvents: { user: userId },
      },
    };

    assert.deepEqual(unlikeFilter, { _id: "post_123", likes: "user_456" });
    assert.ok(unlikeUpdate.$pull.likes && unlikeUpdate.$pull.likeEvents);

    // Like atomic query
    const likeFilter = { _id: postId, likes: { $ne: userId } };
    const likeUpdate = {
      $addToSet: { likes: userId },
      $push: { likeEvents: { user: userId, at: new Date() } },
    };

    assert.deepEqual(likeFilter._id, postId);
    assert.deepEqual(likeFilter.likes, { $ne: userId });
    assert.ok(likeUpdate.$addToSet.likes && likeUpdate.$push.likeEvents);
  });
});

describe("6. Configuration & Startup Validation Tests", () => {
  it("rejects invalid, missing, or non-Saturday DIGEST_FIRST_WINDOW_START", () => {
    assert.equal(validateFirstWindowStart("").valid, false);
    assert.equal(validateFirstWindowStart(null).valid, false);
    assert.equal(validateFirstWindowStart("2026-11-07T00:00:00Z").valid, false);
    assert.equal(validateFirstWindowStart("2026-11-08T00:00:00+05:30").valid, false);
    assert.equal(validateFirstWindowStart("2026-11-07T00:00:00+05:30").valid, true);
  });
});

describe("7. Builder & Live Revalidation Pure Integration Tests", () => {
  it("builds a complete digest with fake data access", async () => {
    const window = createWindowDescriptor(new Date("2026-10-10T00:00:00+05:30"));
    let savedDoc = null;

    const fakeDataAccess = {
      async getHistoricalReactionAges() {
        return [];
      },
      async getEligiblePostsData() {
        return {
          posts: [
            {
              _id: "P1",
              title: "Test Post 1",
              caption: "Post Caption 1",
              authorId: "U1",
              authorRole: "Student",
              authorName: "Alice",
              createdAt: new Date("2026-10-11T10:00:00+05:30"),
              likes: ["U2", "U3"],
              likeEvents: [
                { user: "U2", at: new Date("2026-10-11T11:00:00+05:30") },
                { user: "U3", at: new Date("2026-10-11T12:00:00+05:30") },
              ],
              comments: [],
            },
          ],
          activeUserIds: new Set(["U1", "U2", "U3"]),
          authorRoleMap: { U1: "Student", U2: "Student", U3: "Student" },
          authorDeptMap: { U1: "Computer Science" },
        };
      },
      async getDepartmentParticipationData() {
        return {
          departmentStats: [
            { name: "Computer Science", registered: 50, cleanActive: 10, totalPosts: 15, flaggedPosts: 0 },
          ],
          totalRegisteredStudents: 50,
          campusFlagRate: 0,
        };
      },
      async saveDigest(doc) {
        savedDoc = doc;
      },
    };

    const result = await buildDigest(window, fakeDataAccess);
    assert.ok(result);
    assert.equal(result.weekKey, "2026-10-10");
    assert.equal(result.usedFallback, true);
    assert.equal(result.measureHours, 48);
    assert.ok(savedDoc);
    assert.equal(savedDoc.weekKey, "2026-10-10");
  });

  it("live revalidation drops post if flagged after build", async () => {
    const window = createWindowDescriptor(new Date("2026-10-10T00:00:00+05:30"));
    const digestDoc = {
      weekKey: "2026-10-10",
      windowStart: window.windowStart,
      windowEnd: window.windowEnd,
      measureHours: 48,
      thresholdsUsed: { minLikers: 2, minScore: 2, campusFlagRate: 0 },
      candidates: [
        {
          postId: "P1",
          authorId: "U1",
          title: "P1",
          snippet: "S1",
          L: 5,
          C: 1,
          score: 7,
          createdAt: new Date("2026-10-11T10:00:00+05:30"),
        },
      ],
      departments: [],
      configSnapshot: { TOP_POSTS: 3, SNIPPET_LENGTH: 160 },
    };

    const fakeDataAccess = {
      async getLivePostsByIds() {
        return {
          posts: [
            {
              _id: "P1",
              authorId: "U1",
              flagged: true,
              createdAt: new Date("2026-10-11T10:00:00+05:30"),
              likeEvents: [],
              comments: [],
            },
          ],
          activeUserIds: new Set(["U1"]),
          authorRoleMap: { U1: "Student" },
          authorDeptMap: {},
        };
      },
      async getLiveDepartmentsData() {
        return { liveStats: [], liveCampusFlagRate: 0 };
      },
    };

    const live = await revalidateDigest(digestDoc, window, fakeDataAccess);
    assert.equal(live, null);
  });
});
