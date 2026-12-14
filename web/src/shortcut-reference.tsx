import { useRef, useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogTitle,
  FlowerMark,
  Heading,
  Input,
  KbdShortcut,
  SearchIcon,
  Switch,
  Text,
} from "@flora/florets";

import {
  letterShortcut,
  displayBinding,
  shortcuts,
  useShortcutSettings,
  type ShortcutGroup,
} from "./shortcuts";

const entries = Object.values(shortcuts);
const groups = [...new Set(entries.map((entry) => entry.group))];

function filterShortcuts(value: string) {
  const query = value.trim().toLowerCase();
  if (!query) return entries;

  // Looking up R should find Reply without matching every label containing an r.
  if (query.length === 1) {
    const direct = entries.filter(({ binding }) =>
      binding.toLowerCase().split(" ").includes(query),
    );
    if (direct.length > 0) return direct;
  }
  const input = query
    .replaceAll(/command|cmd|ctrl|control|⌘/gu, "mod")
    .replaceAll("⇧", "shift")
    .replaceAll(/[+ →]/gu, "");
  const keyMatches = entries.filter(
    ({ binding }) => binding.toLowerCase().replaceAll(/[+ ]/gu, "") === input,
  );
  if (keyMatches.length > 0) return keyMatches;
  const words = query.split(/\s+/u);
  return entries.filter(({ binding, title, group, keywords }) => {
    if (input && binding.toLowerCase().replaceAll(/[+ ]/gu, "").startsWith(input)) return true;
    const text = [title, group, binding, ...keywords].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function ReferenceContent({
  activeGroup,
  returnTo,
}: {
  activeGroup: ShortcutGroup;
  returnTo: HTMLElement | null;
}) {
  const { enabled, change } = useShortcutSettings();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const filtered = filterShortcuts(query);
  const ordered = [activeGroup, ...groups.filter((group) => group !== activeGroup)];
  return (
    <DialogContent
      className="flex h-[min(708px,calc(100dvh-2rem))] w-[min(720px,calc(100vw-2rem))] flex-col gap-0 overflow-hidden p-0 shadow-2xl sm:h-[min(480px,calc(100dvh-2rem))] sm:max-w-none"
      initialFocus={search}
      finalFocus={() =>
        returnTo?.isConnected === true && returnTo !== document.body
          ? returnTo
          : document.querySelector<HTMLElement>("#main-content")
      }
    >
      <div className="shrink-0 border-b px-5 pt-4 pb-3">
        <DialogTitle className="flex items-center gap-2 pr-7">
          <FlowerMark className="text-xl" />
          {shortcuts.help.title}
        </DialogTitle>
        <div className="relative mt-4">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            ref={search}
            className="h-9 pl-9"
            value={query}
            aria-label="Search shortcuts"
            placeholder="Search by action or key…"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        <span role="status" className="sr-only">
          {filtered.length} {filtered.length === 1 ? "shortcut" : "shortcuts"}
        </span>
        {filtered.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <Text tone="muted">No matching shortcuts</Text>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-x-10 gap-y-4 sm:grid-cols-2 sm:gap-y-5">
            {ordered.map((group) => {
              const items = filtered.filter((entry) => entry.group === group);
              if (items.length === 0) return null;
              return (
                <section key={group} aria-label={group}>
                  <Heading level={3} className="mb-1 text-xs font-medium text-muted-foreground">
                    {group}
                  </Heading>
                  <dl>
                    {items.map(({ title, binding }) => {
                      const off = !enabled && letterShortcut(binding);
                      return (
                        <div
                          key={binding}
                          className="flex min-h-8 items-center justify-between gap-3 py-1"
                        >
                          <dt>{title}</dt>
                          <dd className={off ? "shrink-0 opacity-50" : "shrink-0"}>
                            {off && <span className="sr-only">Disabled</span>}
                            <KbdShortcut value={displayBinding(binding)} />
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                </section>
              );
            })}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-t px-5 py-3.5">
        <label htmlFor="letter-shortcuts">Letter shortcuts</label>
        <Switch id="letter-shortcuts" checked={enabled} onCheckedChange={change} />
      </div>
    </DialogContent>
  );
}

export function ShortcutReference({ activeGroup }: { activeGroup: ShortcutGroup }) {
  const { reference, setReference } = useShortcutSettings();
  if (!reference) return null;
  return (
    <Dialog
      defaultOpen
      onOpenChangeComplete={(open) => {
        if (!open) setReference(null);
      }}
    >
      <ReferenceContent activeGroup={activeGroup} returnTo={reference.returnTo} />
    </Dialog>
  );
}
