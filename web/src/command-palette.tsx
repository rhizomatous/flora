/* oxlint-disable import/max-dependencies -- The palette combines workspace commands with searchable project, chat and automation results. */
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";

import {
  CommandIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  FlowerMark,
  SidebarMenuButton,
  useSidebar,
} from "@flora/florets";

import { automationSchema, type Automation } from "./automation-schemas";
import type { Chat } from "./chat-schemas";
import { PaletteResults } from "./palette-results";
import type { ProjectSummary } from "./project-schemas";
import { isExpired, request } from "./request";
import { ShortcutHint } from "./shortcut-controls";
import { ShortcutReference } from "./shortcut-reference";
import { ariaShortcut, modifier, shortcuts, useShortcuts, useShortcutSettings } from "./shortcuts";
import { useWorkspaceCommands } from "./workspace-commands";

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
  visibleChats,
  chats,
  projects,
  onExpired,
}: {
  path: string;
  focusView: (selector: string) => void;
  visibleChats: Chat[];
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
  const { setReference } = useShortcutSettings();
  const commands = useWorkspaceCommands({
    path,
    chats: chats ?? [],
    visibleChats,
    focusView,
    showShortcuts: () => {
      const origin = open ? previous.current : document.activeElement;
      previous.current = null;
      setReference({ returnTo: origin instanceof HTMLElement ? origin : null });
    },
  });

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

  useShortcuts(
    [
      {
        id: "palette",
        ...shortcuts.palette,
        run: () => {
          changeOpen(!open);
        },
      },
      ...commands.actions,
    ],
    open,
  );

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
    <>
      <ShortcutReference activeGroup={commands.activeGroup} />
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
          aria-keyshortcuts={ariaShortcut(shortcuts.palette.binding)}
          render={
            <SidebarMenuButton
              aria-label="Command palette"
              className={isMobile && !openMobile ? "hidden" : ""}
            >
              <CommandIcon />
              {shortcuts.palette.title}
              <ShortcutHint binding={shortcuts.palette.binding} compact />
            </SidebarMenuButton>
          }
        />
        <DropdownMenuContent
          finalFocus={() => previous.current ?? false}
          aria-label="Command palette"
        >
          {open && (
            <PaletteResults
              commands={commands}
              now={now}
              chats={chats ?? []}
              projects={projects}
              automations={automations ?? []}
              query={query}
              category={category}
              onSelect={(entry) => {
                setOpen(false);
                // The reference inherits the focus target and any open mobile sheet.
                if (entry.binding === shortcuts.help.binding) return;
                previous.current = null;
                setOpenMobile(false);
              }}
            />
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
