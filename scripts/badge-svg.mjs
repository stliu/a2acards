// The status badge of a listing, served at /badges/{slug}.svg.
import { safeDisplayText } from "../src/lib/publisher-data.js";

function escapeXml(str) {
  return safeDisplayText(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderBadgeSvg(entry) {
  const label = entry.mcpUrl ? "Agent Card" : "A2A Card";
  const isOnline = !entry.health || entry.health.status === "online";
  let value = "v1.0 Valid";
  let color = "#0A7C59";

  if (!isOnline) {
    value = "Unreachable";
    color = "#6B7482";
  } else if (entry.mcpUrl) {
    value = "MCP only";
    color = "#B45309";
  } else if (!entry.v1Valid) {
    value = entry.specVersion === "0.3-legacy" ? "v0.3 Legacy" : "Partial v1.0";
    color = "#B45309";
  }

  const labelWidth = 64;
  const valueWidth = Math.max(66, value.length * 6.8 + 16);
  const totalWidth = Math.round(labelWidth + valueWidth);
  const labelX = Math.round(labelWidth / 2);
  const valueX = Math.round(labelWidth + valueWidth / 2);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${escapeXml(
    `${label}: ${value}`
  )}">
  <title>${escapeXml(`${entry.card.name} — ${label}: ${value}`)}</title>
  <rect width="${labelWidth}" height="20" rx="3" fill="#111418"/>
  <rect x="${labelWidth - 3}" width="${Math.round(valueWidth) + 3}" height="20" rx="3" fill="${color}"/>
  <rect x="${labelWidth - 3}" width="6" height="20" fill="${color}"/>
  <g fill="#FFFFFF" text-anchor="middle" font-family="ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="11" font-weight="600">
    <text x="${labelX}" y="14">${escapeXml(label)}</text>
    <text x="${valueX}" y="14">${escapeXml(value)}</text>
  </g>
</svg>\n`;
}
