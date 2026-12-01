import { createContext, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "@flora/florets";

const TopbarContext = createContext<HTMLElement | null>(null);

/** Keeps routed page controls on the shell while their content stays in the canvas. */
export function PageFrame({ children, topbar = true }: { children: ReactNode; topbar?: boolean }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  return (
    <TopbarContext value={target}>
      {topbar && (
        <header ref={setTarget} className="florets-topbar flex shrink-0 items-center gap-2 px-3">
          <span className="sidebar-toggle-space" aria-hidden="true" />
        </header>
      )}
      {(!topbar || target) && children}
    </TopbarContext>
  );
}

export function PageTopbar({ children }: { children: ReactNode }) {
  const target = useContext(TopbarContext);
  return target ? createPortal(children, target) : null;
}

export function PageCanvas({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="page-canvas"
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-surface-canvas ring-1 ring-inset ring-border",
        className,
      )}
      {...props}
    />
  );
}
