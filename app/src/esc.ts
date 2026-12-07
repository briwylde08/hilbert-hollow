/**
 * Text that did not come from this repo (a citizen's name or platform, a model-written label) must never be read as
 * markup. Two guards, used together:
 *  - `plain` runs over everything the register sends, so no string from it can open a tag wherever it ends up;
 *  - `esc` is for the places such text is written into HTML, and is required inside an attribute, where a quote
 *    alone is enough to break out.
 */
export const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Replace angle brackets with look-alikes in every string of a JSON value, in place of trusting each use of it. */
export function plain<T>(v: T): T {
  if (typeof v === "string") return v.replace(/</g, "‹").replace(/>/g, "›") as T;
  if (Array.isArray(v)) return v.map(plain) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = plain(x);
    return out as T;
  }
  return v;
}
