/**
 * Direction isolation — SURVEM-PS-11 (D-126, FR-05, FR-11).
 *
 * The UI flips; the data does not. Every engineering value
 * (coordinate, code, azimuth, version, file name, hash, CRS label)
 * renders through <Ltr>: `dir="ltr"` plus `unicode-bidi: isolate`,
 * so it can never be visually reordered inside an Arabic sentence.
 * User content (project/dataset names, descriptions, notes,
 * instrument, owner) renders through <Bidi>: direction follows the
 * content itself (`dir="auto"`) but isolated from the surrounding
 * sentence, which also neutralizes bidi-control characters in a
 * name (AC-07) — they cannot reorder the UI around them.
 *
 * Inline style, not a Tailwind class: isolation is a correctness
 * property and must not depend on CSS generation.
 */

import type { ReactNode } from "react";

const ISOLATE = { unicodeBidi: "isolate" } as const;

/** Engineering value: always LTR, Western digits, isolated. */
export function Ltr({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span dir="ltr" style={ISOLATE} className={className}>
      {children}
    </span>
  );
}

/** User content: own direction, isolated from the sentence. */
export function Bidi({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span dir="auto" style={ISOLATE} className={className}>
      {children}
    </span>
  );
}
