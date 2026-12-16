import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import {
  ScrollArea,
  Button,
  Empty,
  Input,
  SearchIcon,
  XIcon,
  ToggleGroup,
  ToggleGroupItem,
} from "@flora/florets";

import { PageTitle, PageTopbar } from "./page-frame";

/** Owns page heading and search focus while callers own filtering and results. */
export function ListPage({
  title,
  parents,
  searchLabel,
  searchPlaceholder,
  closeSearchLabel,
  query,
  onQueryChange,
  actions,
  filters,
  children,
}: {
  title: string;
  parents?: { label: string; href: string }[];
  searchLabel: string;
  searchPlaceholder: string;
  closeSearchLabel: string;
  query: string;
  onQueryChange: (query: string) => void;
  actions?: ReactNode;
  filters: ReactNode;
  children: ReactNode;
}) {
  const headingID = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    heading.current?.focus();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Reused collection views refocus their heading when navigation changes the title.
  }, [title]);
  useEffect(() => {
    if (searching) search.current?.focus();
  }, [searching]);
  function closeSearch() {
    onQueryChange("");
    setSearching(false);
    searchButton.current?.focus();
  }
  return (
    <section aria-labelledby={headingID} className="flex min-h-0 flex-1 flex-col">
      <PageTopbar>
        <PageTitle parents={parents} id={headingID} ref={heading} tabIndex={-1}>
          {title}
        </PageTitle>
        <Button
          variant="ghost"
          size="icon-sm"
          ref={searchButton}
          aria-label={searchLabel}
          aria-expanded={searching}
          onClick={() => {
            if (searching) closeSearch();
            else setSearching(true);
          }}
        >
          <SearchIcon />
        </Button>
        {actions}
      </PageTopbar>
      <ScrollArea className="flex-1" contentClassName="p-3">
        {filters}
        {searching && (
          <div className="mb-3 flex items-center gap-2">
            <Input
              ref={search}
              aria-label={searchLabel}
              placeholder={searchPlaceholder}
              value={query}
              onChange={(event) => {
                onQueryChange(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") closeSearch();
              }}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={closeSearchLabel}
              onClick={closeSearch}
            >
              <XIcon />
            </Button>
          </div>
        )}
        {children}
      </ScrollArea>
    </section>
  );
}

export function ListFilters<T extends string>({
  label,
  options,
  value,
  onChange,
  children,
}: {
  label: string;
  options: readonly { id: T; label: string; count?: number | undefined }[];
  value: T;
  onChange: (value: T) => void;
  children: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <ToggleGroup
        aria-label={label}
        size="sm"
        variant="outline"
        value={[value]}
        onValueChange={(values) => {
          const selected = options.find((option) => option.id === values[0]);
          if (selected) onChange(selected.id);
        }}
        className="max-w-full flex-wrap gap-1.5"
      >
        {options.map((option) => (
          <ToggleGroupItem key={option.id} value={option.id}>
            {option.label}
            {option.count !== undefined && (
              <span className="text-xs text-muted-foreground">{option.count}</span>
            )}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {children}
    </div>
  );
}

export function ListEmpty({ children }: { children: ReactNode }) {
  return (
    <Empty role="status" className="gap-2 py-12 text-sm text-muted-foreground">
      {children}
    </Empty>
  );
}
