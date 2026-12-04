import type { ComponentProps } from "react";

import { cn } from "../lib/utils";

export function LoadingIndicator({
  animated = true,
  className,
  ...props
}: ComponentProps<"span"> & { animated?: boolean }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      {...props}
      data-slot="loading-indicator"
      data-animated={animated}
      className={cn(
        "inline-grid h-[1.125em] w-[0.875em] shrink-0 grid-cols-[repeat(2,0.3125em)] grid-rows-[repeat(2,0.3125em)] content-center justify-start gap-[0.1875em] align-middle text-base",
        className,
      )}
    >
      <span aria-hidden="true" className="florets-loading-indicator-dot" />
      <span aria-hidden="true" className="florets-loading-indicator-dot" />
      <span aria-hidden="true" className="florets-loading-indicator-dot" />
      <span aria-hidden="true" className="florets-loading-indicator-dot" />
    </span>
  );
}
