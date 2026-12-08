import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { checkSeedSubmission } from "./check-seed-submission.mjs";
import { SEED_FILENAME } from "./registry-sources.mjs";

const repository = "stliu/a2acards";
const api = `repos/${repository}`;
const context = "a2acards/seed-ci";
const shaPattern = /^[0-9a-f]{40}$/;
const prPattern = /^[1-9][0-9]*$/;
const baseSha = process.env.GITHUB_SHA;
const runId = process.env.GITHUB_RUN_ID;
const requestedPR = process.env.SEED_CI_PR || "";
const seedDirectory = "registry/seeds/";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", timeout: 60_000 }).trim();
}

function gh(...args) {
  return execFileSync("gh", ["api", "--hostname", "github.com", ...args], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 60_000,
  }).trim();
}

function eligibleRepository(pr) {
  return pr.state === "open" && pr.base.ref === "main" && pr.base.repo.full_name === repository &&
    pr.head.repo?.id !== undefined && pr.head.repo.id !== pr.base.repo.id &&
    prPattern.test(String(pr.number)) && shaPattern.test(pr.head.sha);
}

function publish({ number, head: { sha } }, state, detail) {
  const current = JSON.parse(gh(`${api}/pulls/${number}`));
  const currentBase = gh(`${api}/git/ref/heads/main`, "--jq", ".object.sha");
  if (!eligibleRepository(current) || current.head.sha !== sha || currentBase !== baseSha) {
    console.log(`PR #${number}: head or main changed, will check again.`);
    return;
  }
  gh("--method", "POST", `${api}/statuses/${sha}`,
    "-f", `state=${state}`,
    "-f", `context=${context}`,
    "-f", `description=${detail} (main ${baseSha})`,
    "-f", `target_url=https://github.com/${repository}/actions/runs/${runId}`);
}

function alreadyChecked(headSha) {
  // The combined-status response can omit the creator. List individual statuses for attribution.
  const statuses = JSON.parse(gh(`${api}/commits/${headSha}/statuses?per_page=30`));
  const latest = statuses.find(status => status.context === context);
  return latest?.creator?.login === "github-actions[bot]" &&
    (latest.state === "success" || latest.state === "failure") &&
    latest.description?.endsWith(`(main ${baseSha})`);
}

const npmEnv = { ...process.env };
delete npmEnv.GH_TOKEN;
delete npmEnv.GITHUB_TOKEN;

function npm(...args) {
  execFileSync("npm", args, { env: npmEnv, stdio: "inherit", timeout: 120_000 });
}

let installed = false;
function buildSeed(filePath, text) {
  if (!installed) {
    npm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
    installed = true;
  }
  fs.writeFileSync(filePath, text, { flag: "wx" });
  try {
    npm("run", "validate:cards");
    npm("test");
    npm("run", "build");
  } finally {
    fs.unlinkSync(filePath);
  }
}

function checkPR(pr) {
  const { number, head: { sha } } = pr;
  if (alreadyChecked(sha)) return;

  const files = JSON.parse(gh(`${api}/compare/${baseSha}...${sha}?per_page=1`, "--jq", ".files"));
  if (!Array.isArray(files)) throw new Error("GitHub did not return a file comparison.");
  const [file] = files;
  if (files.length !== 1 || file.status !== "added" ||
      !file.filename.startsWith(seedDirectory) || !SEED_FILENAME.test(file.filename.slice(seedDirectory.length))) {
    console.log(`PR #${number}: skipped; expected one new seed file.`);
    return;
  }

  // Fetch GitHub's pull ref as objects. The worktree stays on trusted main.
  git("fetch", "--no-tags", "--no-recurse-submodules", `https://github.com/${repository}.git`, `refs/pull/${number}/head`);
  if (git("rev-parse", "FETCH_HEAD") !== sha) {
    console.log(`PR #${number}: head changed while fetching, will check again.`);
    return;
  }

  const result = checkSeedSubmission({ baseRef: baseSha, headRef: sha });
  console.log(`PR #${number}: ${result.status}: ${JSON.stringify(result.reason)}`);
  if (result.status === "skipped") return;
  if (result.status === "rejected") {
    publish(pr, "failure", "Seed validation failed. See workflow log");
    return;
  }

  let state = "success";
  let detail = "Seed validation and build passed";
  try {
    buildSeed(result.path, result.text);
  } catch (error) {
    console.error(`PR #${number}: trusted CI command failed (${error.code ?? error.status ?? "unknown"}).`);
    state = "error";
    detail = "Seed CI could not complete. See workflow log";
    process.exitCode = 1;
  }
  publish(pr, state, detail);
}

if (!shaPattern.test(baseSha) || !prPattern.test(runId) || git("rev-parse", "HEAD") !== baseSha) {
  throw new Error("Run seed CI from its trusted main checkout in GitHub Actions.");
}
if (requestedPR && !prPattern.test(requestedPR)) throw new Error("Expected a numeric pull request number.");

const prs = requestedPR
  ? [JSON.parse(gh(`${api}/pulls/${requestedPR}`))]
  : JSON.parse(gh("--paginate", "--slurp", `${api}/pulls?state=open&base=main&per_page=100`)).flat();

for (const pr of prs.filter(eligibleRepository)) {
  try {
    checkPR(pr);
  } catch (error) {
    console.error(`PR #${pr.number}: check could not be completed (${error.code ?? error.status ?? "see logs"}).`);
    process.exitCode = 1;
  }
}
