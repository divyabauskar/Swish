const {
  MIN_DEPT_ACTIVE,
  MIN_DEPT_SHARE,
  TOP_DEPARTMENTS,
  Z,
} = require("../../config/digestConfig");
const { wilsonLower } = require("./math");

// Flag check
function isDepartmentFlagHeavy(flaggedPosts, totalPosts, campusFlagRate, z = Z) {
  if (totalPosts === 0) return false;
  const lowerBound = wilsonLower(flaggedPosts, totalPosts, z);
  return lowerBound > campusFlagRate;
}

// Winning department
function rankDepartments(
  departmentStats = [],
  totalRegisteredStudents = 0,
  campusFlagRate = 0,
  options = {}
) {
  const minActive = options.minDeptActive ?? MIN_DEPT_ACTIVE;
  const minShare = options.minDeptShare ?? MIN_DEPT_SHARE;
  const topLimit = options.topDepartments ?? TOP_DEPARTMENTS;
  const zVal = options.z ?? Z;

  const minRegisteredThreshold = minShare * totalRegisteredStudents;

  // Filter and rank departments
  const qualified = [];

  for (const dept of departmentStats) {
    if (!dept || !dept.name) continue;
    const { registered = 0, cleanActive = 0, totalPosts = 0, flaggedPosts = 0 } = dept;

    if (registered < minRegisteredThreshold) {
      continue;
    }

    if (cleanActive < minActive) {
      continue;
    }

    if (isDepartmentFlagHeavy(flaggedPosts, totalPosts, campusFlagRate, zVal)) {
      continue;
    }

    const rate = registered > 0 ? cleanActive / registered : 0;
    const wilsonScore = wilsonLower(cleanActive, registered, zVal);

    qualified.push({
      name: dept.name.trim(),
      registered,
      cleanActive,
      rate,
      wilsonScore,
      totalPosts,
      flaggedPosts,
    });
  }

  qualified.sort((a, b) => {
    if (b.wilsonScore !== a.wilsonScore) {
      return b.wilsonScore - a.wilsonScore;
    }
    return b.cleanActive - a.cleanActive;
  });

  return qualified.slice(0, topLimit);
}

module.exports = {
  isDepartmentFlagHeavy,
  rankDepartments,
};
