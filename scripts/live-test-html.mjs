// The "Live test" section of a card page and the badge for a completed test task.
import { escapeHtml as esc } from "./render-home.mjs";
import { describeLiveTest, LIVE_TEST_GUIDE_PATH } from "../src/lib/live-test.js";
import { addDays } from "../src/lib/uptime.js";

// Class names are written out in full so Tailwind finds them in this file.
const DAY_CLASS = {
  1: "h-5 flex-1 bg-[#10B981]",
  0: "h-5 flex-1 bg-[#EF4444]",
  "-": "h-5 flex-1 bg-[#94A3B8]",
  ".": "h-5 flex-1 bg-[#E2E6EC]",
};
const DAY_LABEL = { 1: "completed", 0: "did not complete", "-": "could not test", ".": "no test" };
const GOOD = new Set(["answered", "completed"]);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(date) {
  const [, month, day] = date.slice(0, 10).split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}`;
}

const line = (title, text, good) => `<div><dt class="font-medium text-[#111418]">${title}</dt><dd class="${good ? "text-[#0A7C59]" : "text-[#4F5866]"}">${esc(text)}</dd></div>`;

function historyStrip(task) {
  const start = addDays(task.lastDay, -(task.days.length - 1));
  const count = (mark) => [...task.days].filter((day) => day === mark).length;
  // One run of equal days is one block, so 90 days stay a few elements.
  const blocks = [...task.days.matchAll(/(.)\1*/g)]
    .map(({ 0: run, 1: mark }) => `<span class="${DAY_CLASS[mark]}" style="flex-grow:${run.length}" title="${esc(DAY_LABEL[mark])}"></span>`)
    .join("");
  const label = `Test task, ${start} to ${task.lastDay}: ${count("1")} completed, ${count("0")} did not complete, ${count("-")} could not be tested.`;
  const rate = task.percent === null ? `${task.checks} ${task.checks === 1 ? "test" : "tests"} so far.` : `Completed in ${task.passes} of ${task.checks} tests.`;
  return `<div class="flex overflow-hidden rounded-[2px]" role="img" aria-label="${esc(label)}">${blocks}</div>
            <div class="flex justify-between font-mono text-[11px] text-[#6B7482]"><span>${esc(shortDate(start))}</span><span>${esc(shortDate(task.lastDay))} (UTC)</span></div>
            <p class="text-[13px] text-[#4F5866]">${esc(rate)}</p>`;
}

/**
 * Card page section with what we got back from the agent itself. All of it changes from test to
 * test, so it stays out of the content hash behind sitemap dates and IndexNow.
 */
export function renderLiveTestSection(entry) {
  const liveTest = entry.trust?.liveTest;
  if (!liveTest) return "";
  const words = describeLiveTest(liveTest);
  const { readOnly, task } = liveTest;
  return `<!-- seo:volatile --><section id="live-test" class="rounded-lg border border-[#E2E6EC] bg-white p-5 space-y-3">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h2 class="text-[14px] font-semibold text-[#111418]">Live test</h2>
              <a href="${esc(entry.trust.reportUrl)}" class="text-[12px] text-[#0A7C59] underline underline-offset-2">Report a wrong result</a>
            </div>
            <dl class="space-y-2 text-[13px] leading-relaxed">
              ${readOnly ? line("Answers A2A requests", words.readOnly, GOOD.has(readOnly.status)) : ""}
              ${task ? line("Publisher's test task", words.task, GOOD.has(task.status)) : ""}
            </dl>
            ${task?.days ? historyStrip(task) : ""}
            <p class="text-[12px] text-[#6B7482]">This says what happened when we called the agent at that time. It does not rate the quality or safety of the agent or cover its other skills. <a href="${LIVE_TEST_GUIDE_PATH}" class="text-[#0A7C59] underline underline-offset-2">How we test</a></p>
          </section><!-- /seo:volatile -->`;
}

/** True while the latest test task completed, which is when the listing has a test badge. */
export const hasTestBadge = (entry) => entry.trust?.liveTest?.task?.status === "completed";

/** Served at /badge/test/<slug>.svg while the latest test task completed. */
export function testBadgeSvg(entry) {
  const value = `Completed ${shortDate(entry.trust.liveTest.task.checkedAt)}`;
  const labelWidth = 68;
  const valueWidth = Math.round(value.length * 6.4 + 16);
  const width = labelWidth + valueWidth;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="Test task: ${value}">
  <title>Test task completed on a2acards.com, ${entry.trust.liveTest.task.checkedAt.slice(0, 10)} UTC</title>
  <rect width="${labelWidth}" height="20" rx="3" fill="#111418"/>
  <rect x="${labelWidth - 3}" width="${valueWidth + 3}" height="20" rx="3" fill="#0A7C59"/>
  <rect x="${labelWidth - 3}" width="6" height="20" fill="#0A7C59"/>
  <g fill="#FFFFFF" text-anchor="middle" font-family="ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="11" font-weight="600">
    <text x="33" y="14">Test task</text>
    <text x="${labelWidth + Math.round(valueWidth / 2)}" y="14">${value}</text>
  </g>
</svg>
`;
}
