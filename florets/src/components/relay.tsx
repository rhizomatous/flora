import type { ComponentProps } from "react";

import { cn } from "../lib/utils";

export function Relay({
  animated = true,
  className,
  ...props
}: ComponentProps<"span"> & { animated?: boolean }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      {...props}
      data-slot="relay"
      data-animated={animated}
      className={cn(
        "inline-grid h-[1.125em] w-[1.75em] shrink-0 grid-cols-3 items-center justify-items-center gap-[0.125em] align-middle text-base",
        className,
      )}
    >
      <span aria-hidden="true" className="florets-relay-dot" />
      <span aria-hidden="true" className="florets-relay-dot" />
      <span aria-hidden="true" className="florets-relay-dot" />
    </span>
  );
}
