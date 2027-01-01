// Copies the results of a live test run into registry/live-tests/results.json, leaving out
// anything that is not a result. Usage: node scripts/live-test-import.mjs <file>
import fs from "node:fs";
import path from "node:path";
import { readResults, serializeResults } from "../src/lib/live-test.js";

const target = path.resolve(import.meta.dirname, "..", "registry", "live-tests", "results.json");
const results = readResults(JSON.parse(fs.readFileSync(process.argv[2], "utf8")));
fs.writeFileSync(target, serializeResults(results), "utf8");
console.log(`Results for ${Object.keys(results.agents).length} agents.`);
