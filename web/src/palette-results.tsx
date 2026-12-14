/* oxlint-disable import/max-dependencies -- Search combines destinations from across the workspace. */

import {
  DropdownMenuGroup,
  DropdownMenuItem,
  FolderIcon,
  Repeat2Icon,
  GearIcon,
} from "@flora/florets";

import type { Automation } from "./automation-schemas";
import type { Chat } from "./chat-schemas";
import { chatAge, chatStatus } from "./chat-status";
import { settingsPages } from "./preferences";
import type { ProjectSummary } from "./project-schemas";
import { PullStatusIcon } from "./pull-links";
import { usePullNavigation } from "./pull-navigation";
import { collectPullRequests, type TrackedPull } from "./pull-requests";
import { ShortcutHint } from "./shortcut-controls";
import { ariaShortcut, letterShortcut, useShortcutSettings } from "./shortcuts";
import { isChatSeen } from "./sidebar-status";
import type { Action, useWorkspaceCommands } from "./workspace-commands";

type Entry = Action & { label?: string; pull?: TrackedPull };

type ResultProps = { entry: Entry; onSelect: (entry: Entry) => void };

function PullResult({ entry, onSelect }: ResultProps) {
  const navigation = usePullNavigation(entry.pull?.chats[0]);
  return <Result entry={entry} onSelect={onSelect} navigation={navigation} />;
}

function Result({
  entry,
  onSelect,
  navigation,
}: ResultProps & { navigation?: ReturnType<typeof usePullNavigation> }) {
  const { id, title, icon, detail, keywords, pull, disabled, run } = entry;

  const { enabled } = useShortcutSettings();
  const binding =
    entry.binding && (enabled || !letterShortcut(entry.binding)) ? entry.binding : undefined;
  const href = pull?.pull.url ?? (run || disabled === true ? undefined : `#${entry.path ?? id}`);
  return (
    <DropdownMenuItem
      value={id}
      label={title}
      aria-keyshortcuts={binding ? ariaShortcut(binding) : undefined}
      aria-description={
        binding?.includes(" ") === true ? binding.replace(" ", " then ") : undefined
      }
      keywords={keywords ?? []}
      disabled={disabled}
      nativeButton={false}
      {...(href === undefined
        ? {}
        : { render: <a href={href} aria-label={entry.label ?? title} /> })}
      onClick={(event) => {
        onSelect(entry);
        if (
          href !== undefined &&
          (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        ) {
          return;
        }
        if (pull && navigation) {
          event.preventDefault();
          navigation.open(pull.pull);
        } else if (run) run();
      }}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {binding && <ShortcutHint binding={binding} />}
      {detail !== undefined && (
        <span className="flex max-w-[50%] min-w-0 items-center gap-3 text-xs text-muted-foreground">
          {detail}
        </span>
      )}
    </DropdownMenuItem>
  );
}

export function PaletteResults({
  now,
  commands,
  category,
  query,
  chats,
  projects,
  automations,
  onSelect,
}: {
  now: number;
  commands: ReturnType<typeof useWorkspaceCommands>;
  category: string;
  query: string;
  chats: Chat[];
  projects: ProjectSummary[];
  automations: Automation[];
  onSelect: (entry: Entry) => void;
}) {
  const { actions, ordered, current } = commands;
  const names = new Map(projects.map((project) => [project.id, project.name]));
  const others = ordered.filter((chat) => chat !== current);
  const search = query.trim().toLocaleLowerCase();

  const home = category === "All" && !search;

  // Sort both groups and their items. Ties retain the original order, including chat recency.
  function rank(entry: Entry) {
    if (!search) return 0;
    const title = entry.title.toLocaleLowerCase();
    if (title === search) return 0;
    if (title.startsWith(search)) return 1;
    if (title.includes(search)) return 2;
    return 3;
  }
  function group(name: string, entries: Entry[], heading = name) {
    const items = search ? entries.toSorted((a, b) => rank(a) - rank(b)) : entries;
    return { name, heading, items, rank: items[0] ? rank(items[0]) : 4 };
  }

  const groups = [
    group(
      "Chats",
      (home ? others.slice(0, 3) : ordered).map((chat) => {
        const seen = isChatSeen(chat);
        const status = chatStatus(chat, seen);
        const project = names.get(chat.ProjectID) ?? "";
        return {
          id: `chats/${chat.PublicID}`,
          title: chat.Title || "Chat",
          label: [chat.Title || "Chat", project, chat.PublicID, status.label].join(", "),
          keywords: [project, chat.PublicID, status.label, seen ? "" : "unread"],
          icon: (
            <span
              className="sidebar-status size-3.5 shrink-0"
              role="img"
              aria-label={status.label}
              data-tone={status.tone}
              data-filled={status.filled || undefined}
            >
              <span />
            </span>
          ),
          detail: (
            <>
              <span className="hidden truncate sm:block">{project}</span>
              <span className="shrink-0">{chat.PublicID}</span>
              <time className="hidden w-8 text-right sm:block" dateTime={chat.UpdatedAt}>
                {chatAge(chat.UpdatedAt, now)}
              </time>
            </>
          ),
        };
      }),
      home ? "Recent chats" : "Chats",
    ),
    group("Actions", actions),
    group(
      "Settings",
      [
        { title: "Settings", path: "settings" },
        ...settingsPages.flatMap((section) => section.entries),
      ].map((page) => ({
        id: page.path,
        title: page.title,
        icon: <GearIcon />,
        keywords: ["settings", page.path],
      })),
    ),
    group(
      "Pull requests",
      collectPullRequests(chats).map((row) => ({
        id: row.pull.url,
        title: row.pull.title ?? "Pull request",
        label: `${row.repository} #${row.pull.number}: ${row.pull.title ?? "Pull request"}`,
        icon: <PullStatusIcon pull={row.pull} />,
        pull: row,
        keywords: [
          row.repository,
          `#${row.pull.number}`,
          row.pull.author ?? "",
          ...row.chats.map((chat) => chat.PublicID),
        ],
        detail: (
          <>
            <span className="truncate">{row.repository}</span>#{row.pull.number}
          </>
        ),
      })),
    ),
    group(
      "Automations",
      automations.map((item) => ({
        id: `automations/${item.id}`,
        title: item.name,
        icon: <Repeat2Icon />,
        keywords: [names.get(item.projectID) ?? "", item.description ?? ""],
        detail: <span className="truncate">{names.get(item.projectID)}</span>,
      })),
    ),
    group(
      "Projects",
      projects.map((project) => ({
        id: `projects/${project.id}`,
        title: project.name,
        icon: <FolderIcon />,
      })),
    ),
  ];
  return (
    <>
      {groups
        .filter(({ name, items }) => items.length > 0 && (category === "All" || category === name))
        .toSorted((a, b) => a.rank - b.rank)
        .map(({ name, heading, items }) => (
          <DropdownMenuGroup label={heading} key={name}>
            {items.map((entry) =>
              entry.pull ? (
                <PullResult key={entry.id} entry={entry} onSelect={onSelect} />
              ) : (
                <Result key={entry.id} entry={entry} onSelect={onSelect} />
              ),
            )}
          </DropdownMenuGroup>
        ))}
    </>
  );
}
