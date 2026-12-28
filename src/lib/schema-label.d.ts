import type { RegistrySummaryItem } from "./a2a-schema";

type SchemaItem = Pick<Partial<RegistrySummaryItem>, "mcpUrl" | "v1Valid" | "specVersion" | "errorCount">;
export type SchemaKind = "mcp" | "valid" | "legacy" | "errors";
export declare function schemaKind(item: SchemaItem): SchemaKind;
export declare function schemaLabel(item: SchemaItem): string;
export declare function schemaLabelLong(item: SchemaItem): string;
export declare function schemaNotice(item: SchemaItem): string | null;
