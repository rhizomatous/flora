import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";

import {
  CommandIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  FlowerMark,
  SidebarMenuButton,
  Kbd,
  useSidebar,
} from "@flora/florets";

import { automationSchema, type Automation } from "./automation-schemas";
import type { Chat } from "./chat-schemas";
import { PaletteResults } from "./palette-results";
import type { ProjectSummary } from "./project-schemas";
import { isExpired, request } from "./request";

const categories = [
  "All",
  "Chats",
  "Pull requests",
  "Automations",
  "Projects",
  "Actions",
  "Settings",
];

function matches(text: string, query: string) {
  const label = text.toLocaleLowerCase();
  return query
    .toLocaleLowerCase()
    .split(/\s+/u)
    .every((word) => label.includes(word));
}

export function CommandPalette({
  path,
  focusView,
  chats,
  projects,
  onExpired,
}: {
  path: string;
  focusView: (selector: string) => void;
  chats: Chat[] | undefined;
  projects: ProjectSummary[];
  onExpired: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("All");
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(0);
  const [automations, setAutomations] = useState<Automation[]>();
  const previous = useRef<HTMLElement | null>(null);
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const modifier = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl";

  const expire = useEffectEvent(onExpired);
  function changeOpen(next: boolean) {
    if (next) {
      previous.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setAutomations(undefined);
      setNow(Date.now());
      setQuery("");
      setCategory("All");
    }
    setOpen(next);
  }

  const toggle = useEffectEvent(() => {
    changeOpen(!open);
  });

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k"
      ) {
        return;
      }
      if (
        !open &&
        event.target instanceof Element &&
        event.target.closest(
          '.xterm, [role="dialog"]:not([data-sidebar]), [role="alertdialog"], [role="menu"], [data-slot="dropdown-menu-content"]',
        )
      ) {
        return;
      }
      event.preventDefault();
      if (!event.repeat) toggle();
    }
    window.addEventListener("keydown", shortcut, true);
    return () => {
      window.removeEventListener("keydown", shortcut, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const rows = await request(automationSchema.array(), "automations", { signal });
        if (!signal.aborted) setAutomations(rows);
      } catch (error) {
        if (signal.aborted) return;
        setAutomations([]);
        if (isExpired(error)) expire();
        else toast.error("Could not load automations.");
      }
    }
    void load();
    return () => {
      controller.abort();
    };
  }, [open]);

  return (
    <DropdownMenu
      open={open}
      onOpenChange={changeOpen}
      search={{
        label: "Search commands",
        placeholder: "Search chats, actions, settings…",
        listLabel: "Command palette",
        emptyText:
          category === "Automations" && automations === undefined
            ? "Loading…"
            : "No matching results",
        listClassName: "flex-1 min-h-0 max-h-none p-1.5 pt-0",
        palette: {
          categories,
          current: category,
          onChange: setCategory,
          mark: <FlowerMark className="text-base" />,
          modifier,
        },
        query,
        onQueryChange: setQuery,
        filter: matches,
      }}
    >
      <DropdownMenuTrigger
        aria-keyshortcuts="Meta+K Control+K"
        render={
          <SidebarMenuButton
            aria-label="Command palette"
            className={isMobile && !openMobile ? "hidden" : ""}
          >
            <CommandIcon />
            Command palette
            <Kbd className="ml-auto bg-transparent px-0">{modifier} K</Kbd>
          </SidebarMenuButton>
        }
      />
      <DropdownMenuContent
        finalFocus={() => previous.current ?? false}
        aria-label="Command palette"
      >
        {open && (
          <PaletteResults
            focusView={focusView}
            now={now}
            chats={chats ?? []}
            projects={projects}
            automations={automations ?? []}
            path={path}
            query={query}
            category={category}
            modifier={modifier}
            onSelect={() => {
              previous.current = null;
              setOpen(false);
              setOpenMobile(false);
            }}
          />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
