// Backward-compatible entry point.
// The upgraded modular Cloudflare Worker lives in ./src/index.js
// Original v1 monolith is backed up at ./legacy/index.original.js
export { default } from "./src/index.js";
