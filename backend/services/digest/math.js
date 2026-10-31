// Math helpers

const { Z } = require("../../config/digestConfig");

// Wilson lower bound
function wilsonLower(s, n, z = Z) {
  if (n === 0 || !Number.isFinite(n) || !Number.isFinite(s) || s < 0 || n < 0) {
    return 0;
  }
  const p = s / n;
  const zSq = z * z;
  const centre = p + zSq / (2 * n);
  const varianceTerm = (p * (1 - p) + zSq / (4 * n)) / n;
  const margin = z * Math.sqrt(Math.max(0, varianceTerm));
  return (centre - margin) / (1 + zSq / n);
}

// Lower median for bar calculation
function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const clampedP = Math.max(0, Math.min(1, p));
  const index = Math.floor(clampedP * (n - 1));
  return sorted[index];
}

// Clamp value
function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

module.exports = {
  wilsonLower,
  percentile,
  clamp,
};
