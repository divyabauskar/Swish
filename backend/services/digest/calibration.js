const {
  MEASURE_PERCENTILE,
  MEASURE_ROUND_HOURS,
  MIN_MEASURE_HOURS,
  MAX_MEASURE_HOURS,
  MIN_REACTIONS_SAMPLE,
} = require("../../config/digestConfig");
const { percentile, clamp } = require("./math");

// Calibration period
// Same period for every post so posting time cannot help
function computeMeasuringPeriod(ages = [], options = {}) {
  const minSample = options.minReactionsSample ?? MIN_REACTIONS_SAMPLE;
  const percentileVal = options.measurePercentile ?? MEASURE_PERCENTILE;
  const roundHours = options.measureRoundHours ?? MEASURE_ROUND_HOURS;
  const minHours = options.minMeasureHours ?? MIN_MEASURE_HOURS;
  const maxHours = options.maxMeasureHours ?? MAX_MEASURE_HOURS;

  const validAges = Array.isArray(ages) ? ages.filter((a) => typeof a === "number" && !isNaN(a)) : [];
  const sampleSize = validAges.length;

  if (sampleSize === 0) {
    return {
      measureHours: maxHours,
      sampleSize: 0,
      usedFallback: true,
      coverage: null,
    };
  }

  if (sampleSize < minSample) {
    const matchingCount = validAges.filter((age) => age <= maxHours).length;
    return {
      measureHours: maxHours,
      sampleSize,
      usedFallback: true,
      coverage: matchingCount / sampleSize,
    };
  }

  const pVal = percentile(validAges, percentileVal);
  const rounded = Math.ceil(pVal / roundHours) * roundHours;
  const measureHours = clamp(rounded, minHours, maxHours);
  const matchingCount = validAges.filter((age) => age <= measureHours).length;
  const coverage = matchingCount / sampleSize;

  return {
    measureHours,
    sampleSize,
    usedFallback: false,
    coverage,
  };
}

module.exports = {
  computeMeasuringPeriod,
};
