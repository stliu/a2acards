import type { MouseEvent } from "react";

/** False for clicks that open a link in a new tab or window, which the browser should handle. */
export function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
