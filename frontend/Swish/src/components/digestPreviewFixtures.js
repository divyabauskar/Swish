// Preview fixtures
export const PREVIEW_FIXTURES = {
  threePosts: {
    weekKey: "2026-10-10",
    weekLabel: "10 Oct - 16 Oct",
    measureHours: 36,
    showPopup: true,
    campusTop: [
      {
        postId: "prev-1",
        title: "Autonomous Drone for Campus Security",
        snippet: "We successfully flight-tested our quadcopter navigation system across the main academic quad yesterday with real-time obstacle avoidance.",
        authorName: "Ananya Sharma",
        authorDept: "Computer Science",
        likes: 124,
        comments: 38,
      },
      {
        postId: "prev-2",
        title: "Inter-Collegiate Cultural Fest Trophy Winners!",
        snippet: "Huge congratulations to the Swish Drama Society for clinching 1st place at the National Fest finals! The energy was unbelievable.",
        authorName: "Rohan Patel",
        authorDept: "Information Technology",
        likes: 98,
        comments: 26,
      },
      {
        postId: "prev-3",
        title: "Formula Student Electric Vehicle Unveiling",
        snippet: "After 9 months of engineering and machining in the labs, team VoltX officially launched our Gen-3 high-voltage electric powertrain.",
        authorName: "Karthik Verma",
        authorDept: "Mechanical Engineering",
        likes: 85,
        comments: 19,
      },
    ],
    winningDepartment: {
      name: "Computer Science",
      registered: 240,
      cleanActive: 92,
      rate: 0.3833,
    },
  },

  twoPosts: {
    weekKey: "2026-10-10",
    weekLabel: "10 Oct - 16 Oct",
    measureHours: 24,
    showPopup: true,
    campusTop: [
      {
        postId: "prev-1",
        title: "Hackathon 2026 Grand Prize Winners",
        snippet: "Our AI-driven campus accessibility navigator took top honors at the 36-hour hackathon! Immensely grateful to the team.",
        authorName: "Priya Nair",
        authorDept: "AIDS",
        likes: 110,
        comments: 32,
      },
      {
        postId: "prev-2",
        title: "Sunset over Central Library Plaza",
        snippet: "Caught this golden hour glow right after finishing finals. Campus never looked prettier.",
        authorName: "Dev Mehta",
        authorDept: "Civil Engineering",
        likes: 89,
        comments: 14,
      },
    ],
    winningDepartment: {
      name: "AIDS",
      registered: 120,
      cleanActive: 44,
      rate: 0.3667,
    },
  },

  onePost: {
    weekKey: "2026-10-10",
    weekLabel: "10 Oct - 16 Oct",
    measureHours: 48,
    showPopup: true,
    campusTop: [
      {
        postId: "prev-1",
        title: "Campus Blood Donation Camp Milestone",
        snippet: "Over 350 units collected today at the sports complex. Thank you to every student and faculty member who stepped up to save lives.",
        authorName: "Sneha Roy",
        authorDept: "AIML",
        likes: 145,
        comments: 41,
      },
    ],
    winningDepartment: {
      name: "AIML",
      registered: 150,
      cleanActive: 58,
      rate: 0.3867,
    },
  },

  deptOnly: {
    weekKey: "2026-10-10",
    weekLabel: "10 Oct - 16 Oct",
    measureHours: 48,
    showPopup: false,
    campusTop: [],
    winningDepartment: {
      name: "Mechanical Engineering",
      registered: 200,
      cleanActive: 62,
      rate: 0.31,
    },
  },

  empty: null,
};

// Preview url check
export function getPreviewDigestFromUrl() {
  if (typeof window === "undefined") return undefined;
  if (import.meta.env && !import.meta.env.DEV) return undefined;

  const params = new URLSearchParams(window.location.search);
  const previewParam = params.get("campusPulsePreview");

  if (!previewParam) return undefined;

  if (previewParam === "1" || previewParam === "3") {
    return PREVIEW_FIXTURES.threePosts;
  }
  if (previewParam === "2") {
    return PREVIEW_FIXTURES.twoPosts;
  }
  if (previewParam === "single" || previewParam === "spotlight") {
    return PREVIEW_FIXTURES.onePost;
  }
  if (previewParam === "dept") {
    return PREVIEW_FIXTURES.deptOnly;
  }
  if (previewParam === "empty" || previewParam === "0") {
    return PREVIEW_FIXTURES.empty;
  }

  return PREVIEW_FIXTURES.threePosts;
}
