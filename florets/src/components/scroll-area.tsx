"use client";

import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import type { ReactElement } from "react";

import { cn } from "../lib/utils";

// Render the viewport on the existing scroll owner so its ref and event handlers
// keep working. The content observer tracks changes such as new chat messages.
function ScrollArea({
  className,
  viewport,
  viewportClassName,
  contentRender,
  contentClassName,
  children,
  ...props
}: ScrollAreaPrimitive.Root.Props & {
  viewport?: ReactElement;
  viewportClassName?: string;
  contentRender?: ReactElement;
  contentClassName?: string;
}) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={cn("relative flex min-h-0 min-w-0 flex-col", className)}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        render={viewport}
        className={cn(
          "min-h-0 w-full flex-auto rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50",
          viewportClassName,
        )}
      >
        <ScrollAreaPrimitive.Content
          render={contentRender}
          className={cn("min-w-0!", contentClassName)}
        >
          {children}
        </ScrollAreaPrimitive.Content>
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollBar orientation="horizontal" />
      <ScrollAreaPrimitive.Corner className="pointer-events-none" />
    </ScrollAreaPrimitive.Root>
  );
}

function ScrollBar({
  className,
  orientation = "vertical",
  ...props
}: ScrollAreaPrimitive.Scrollbar.Props) {
  return (
    <ScrollAreaPrimitive.Scrollbar
      data-slot="scroll-area-scrollbar"
      data-orientation={orientation}
      orientation={orientation}
      className={cn(
        "flex touch-none p-0.5 select-none data-horizontal:h-3 data-horizontal:flex-col data-vertical:w-3",
        "invisible opacity-0 motion-safe:transition-[opacity,visibility]",
        "data-scrolling:visible data-scrolling:opacity-100 hover:visible hover:opacity-100 active:visible active:opacity-100",
        className,
      )}
      {...props}
    >
      <ScrollAreaPrimitive.Thumb
        data-slot="scroll-area-thumb"
        className="relative flex-1 rounded-full bg-muted-foreground"
      />
    </ScrollAreaPrimitive.Scrollbar>
  );
}

export { ScrollArea, ScrollBar };
