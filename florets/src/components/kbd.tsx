import { Fragment } from "react";

import { cn } from "../lib/utils";

function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-sm bg-muted px-1 font-sans text-xs font-medium text-muted-foreground select-none in-data-[slot=tooltip-content]:bg-surface-canvas/20 in-data-[slot=tooltip-content]:text-surface-canvas dark:in-data-[slot=tooltip-content]:bg-surface-canvas/10 [&_svg:not([class*='size-'])]:size-3",
        className,
      )}
      {...props}
    />
  );
}

function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  );
}

/** Plus joins simultaneous keys. Spaces separate consecutive keystrokes. */
function KbdShortcut({ value }: { value: string }) {
  return (
    <KbdGroup>
      {value.split(" ").map((stroke, index) => (
        <Fragment key={stroke}>
          {index > 0 && (
            <span aria-hidden="true" className="text-xs text-muted-foreground">
              →
            </span>
          )}
          {index > 0 && <span className="sr-only"> then </span>}
          {stroke.split("+").map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
        </Fragment>
      ))}
    </KbdGroup>
  );
}

export { Kbd, KbdGroup, KbdShortcut };
