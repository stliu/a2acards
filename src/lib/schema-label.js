// How the site names the A2A schema state of a listing.
//
// - "mcp": MCP-only listing, no A2A card schema to check
// - "valid": passes the A2A v1.0 schema
// - "legacy": card in the A2A v0.3 format
// - "errors": card in the v1.0 format, or a mix of both, with schema errors
export function schemaKind(item) {
  if (item.mcpUrl) return "mcp";
  if (item.v1Valid) return "valid";
  return item.specVersion === "0.3-legacy" ? "legacy" : "errors";
}

const SHORT = { mcp: "MCP only", valid: "v1.0", legacy: "v0.3", errors: "Card errors" };
const LONG = { mcp: "MCP only", valid: "A2A v1.0 Valid", legacy: "A2A v0.3 card", errors: "Card has schema errors" };

/** Short label for lists. */
export function schemaLabel(item) {
  return SHORT[schemaKind(item)];
}

/** Label for a listing's own page. */
export function schemaLabelLong(item) {
  return LONG[schemaKind(item)];
}

/** One plain sentence for listings that do not pass A2A v1.0, or null. */
export function schemaNotice(item) {
  switch (schemaKind(item)) {
    case "legacy":
      return "This Agent Card uses the older A2A v0.3 format. It does not pass the A2A v1.0 schema, and a client that supports only v1.0 can't use it.";
    case "errors": {
      const count = item.errorCount > 0 ? `${item.errorCount} A2A v1.0 schema ${item.errorCount === 1 ? "error" : "errors"}` : "A2A v1.0 schema errors";
      return `This Agent Card has ${count}. A standard A2A client may refuse it.`;
    }
    default:
      return null;
  }
}
