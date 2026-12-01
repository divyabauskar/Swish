const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();

if (import.meta.env.PROD && !configuredApiUrl) {
  throw new Error("Set VITE_API_URL to the deployed Swish backend URL before building for production.");
}

export const API_BASE_URL = (configuredApiUrl || "http://localhost:3000").replace(/\/+$/, "");
