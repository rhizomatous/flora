import {
  Fragment,
  createContext,
  useContext,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbSeparator,
  Heading,
  ScrollArea,
  cn,
} from "@flora/florets";

type PageParent = { label: string; href: string };

/** Keeps page padding inside the viewport so only overflowing content fades. */
export function PageScroll({
  className,
  children,
}: Pick<ComponentProps<"div">, "className" | "children">) {
  return (
    <ScrollArea fade className="min-h-0 flex-1" viewportClassName={className}>
      {children}
    </ScrollArea>
  );
}

export function PageBreadcrumbs({
  parents,
  children,
  className,
}: {
  parents?: readonly PageParent[] | undefined;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Breadcrumb aria-label="Page breadcrumb" className={cn("min-w-0 flex-1", className)}>
      <BreadcrumbList className="flex-nowrap gap-2 font-normal">
        {parents?.map(({ label, href }) => (
          <Fragment key={href}>
            <BreadcrumbItem className="max-w-[30%] min-w-0 shrink">
              <BreadcrumbLink
                href={href}
                title={label}
                className="truncate rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
              >
                {label}
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="shrink-0">/</BreadcrumbSeparator>
          </Fragment>
        ))}
        <BreadcrumbItem className="min-w-0 flex-1">{children}</BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export function PageTitle({
  parents,
  className,
  ...props
}: Omit<ComponentProps<typeof Heading>, "level"> & {
  parents?: readonly PageParent[] | undefined;
}) {
  return (
    <PageBreadcrumbs parents={parents}>
      <Heading
        level={1}
        aria-current="page"
        className={cn("min-w-0 truncate text-sm leading-5 font-normal tracking-normal", className)}
        {...props}
      />
    </PageBreadcrumbs>
  );
}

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
