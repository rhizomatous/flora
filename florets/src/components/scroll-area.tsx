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
        "group/scrollbar flex touch-none select-none data-horizontal:h-[17px] data-horizontal:flex-col data-horizontal:px-[3px] data-vertical:w-[17px] data-vertical:py-[3px]",
        // Base UI clears data-scrolling after 500ms. Hold for another 500ms before fading.
        "invisible opacity-0 motion-safe:transition-[opacity,visibility] motion-safe:delay-500 motion-safe:duration-250 motion-safe:ease-out",
        "data-scrolling:visible data-scrolling:opacity-100 data-scrolling:delay-0 motion-safe:data-scrolling:duration-100",
        "hover:visible hover:opacity-100 hover:delay-0 active:visible active:opacity-100 active:delay-0",
        className,
      )}
      {...props}
    >
      <ScrollAreaPrimitive.Thumb data-slot="scroll-area-thumb" className="relative flex-1">
        {/* Keep the full track width draggable while the visible thumb expands inward. */}
        <span
          className={cn(
            "pointer-events-none absolute rounded-full bg-black/50 motion-safe:transition-[width,height] motion-safe:ease-out dark:bg-white/55",
            orientation === "vertical"
              ? "inset-y-0 end-[3px] w-[6px] group-hover/scrollbar:w-[10px] group-active/scrollbar:w-[10px]"
              : "inset-x-0 bottom-[3px] h-[6px] group-hover/scrollbar:h-[10px] group-active/scrollbar:h-[10px]",
          )}
        />
      </ScrollAreaPrimitive.Thumb>
    </ScrollAreaPrimitive.Scrollbar>
  );
}

export { ScrollArea, ScrollBar };
