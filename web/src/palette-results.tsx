/* oxlint-disable import/max-dependencies -- Search combines destinations from across the workspace. */
import type { ReactNode } from "react";

import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuShortcut,
  Kbd,
  SquarePenIcon,
  FolderIcon,
  InboxIcon,
  Repeat2Icon,
  GearIcon,
  MessageSquareIcon,
  FilesIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  ClockIcon,
  ListIcon,
  ArchiveIcon,
  TerminalIcon,
  FileTypeIcon,
  SidebarSimpleIcon,
  useSidebar,
} from "@flora/florets";

import type { Automation } from "./automation-schemas";
import { useChatPanelState, workspaceFileView } from "./chat-panel-state";
import type { Chat } from "./chat-schemas";
import { chatAge, chatStatus } from "./chat-status";
import { settingsPages } from "./preferences";
import type { ProjectSummary } from "./project-schemas";
import { PullStatusIcon } from "./pull-links";
import { usePullNavigation } from "./pull-navigation";
import { collectPullRequests, type TrackedPull } from "./pull-requests";
import { isChatSeen } from "./sidebar-status";

type Entry = {
  id: string;
  path?: string;
  title: string;
  label?: string;
  icon: ReactNode;
  keywords?: string[];
  detail?: ReactNode;
  disabled?: boolean;
  run?: () => void;
  pull?: TrackedPull;
};

type ResultProps = { entry: Entry; onSelect: () => void };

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

  const href = pull?.pull.url ?? (run || disabled === true ? undefined : `#${entry.path ?? id}`);
  return (
    <DropdownMenuItem
      value={id}
      label={title}
      keywords={keywords ?? []}
      disabled={disabled}
      nativeButton={false}
      {...(href === undefined
        ? {}
        : { render: <a href={href} aria-label={entry.label ?? title} /> })}
      onClick={(event) => {
        onSelect();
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
  focusView,
  category,
  query,
  path,
  chats,
  projects,
  automations,
  modifier,
  onSelect,
}: {
  now: number;
  focusView: (selector: string) => void;
  category: string;
  query: string;
  path: string;
  chats: Chat[];
  projects: ProjectSummary[];
  automations: Automation[];
  modifier: string;
  onSelect: () => void;
}) {
  const { toggleSidebar, isMobile } = useSidebar();
  const current = chats.find((chat) => path.split("?")[0] === `chats/${chat.PublicID}`);
  const [panel, update] = useChatPanelState(current?.ID ?? "");
  const names = new Map(projects.map((project) => [project.id, project.name]));
  const ordered = chats
    .filter((chat) => chat.Archived !== true)
    .toSorted((a, b) => Date.parse(b.UpdatedAt) - Date.parse(a.UpdatedAt));
  const others = ordered.filter((chat) => chat !== current);
  // Continue after the current chat so repeated jumps reach every waiting chat.
  const index = current ? ordered.indexOf(current) : -1;
  const next = index === -1 ? ordered : [...ordered.slice(index + 1), ...ordered.slice(0, index)];
  const waiting = next.find((chat) => chatStatus(chat).id === "waiting");
  const unread = next.find((chat) => !isChatSeen(chat));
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

  function view(mainView: string) {
    update({
      mainView,
      mainDiffOpen: panel.mainDiffOpen || mainView === "diffs",
      filesOpen: panel.filesOpen || mainView === "files",
      open: panel.open && !window.matchMedia("(max-width: 900px)").matches,
    });
    const target =
      mainView === "chat" ? ".composer-textarea" : '[role="tab"][aria-selected="true"]';
    focusView(`.chat-main-pane ${target}`);
  }

  const actions: Entry[] = [
    {
      id: "chats/new",
      title: "New chat",
      icon: <SquarePenIcon />,
      keywords: ["start create"],
      ...(path === "chats/new" && {
        run: () => {
          focusView("#new-chat-message");
        },
      }),
    },
    {
      id: "automations/new",
      title: "New automation",
      icon: <Repeat2Icon />,
      keywords: ["create schedule"],
    },
    {
      id: "projects/new",
      title: "New project",
      icon: <FolderIcon />,
      keywords: ["create connect repository"],
    },
    {
      id: "waiting",
      title: "Next chat that needs you",
      icon: <InboxIcon />,
      keywords: ["waiting attention question"],
      disabled: !waiting,
      path: `chats/${waiting?.PublicID ?? ""}`,
    },
    {
      id: "unread",
      title: "Next unread chat",
      icon: <MessageSquareIcon />,
      disabled: !unread,
      path: `chats/${unread?.PublicID ?? ""}`,
    },
  ];
  if (current) {
    actions.push(
      {
        id: "chat",
        title: "Focus composer",
        icon: <MessageSquareIcon />,
        keywords: ["reply message follow up"],
        run: () => {
          view("chat");
        },
      },
      {
        id: "diffs",
        title: "Review changes",
        icon: <GitBranchIcon />,
        keywords: ["diffs"],
        run: () => {
          view("diffs");
        },
      },
      {
        id: "files",
        title: "Browse files",
        icon: <FilesIcon />,
        keywords: ["workspace"],
        run: () => {
          view("files");
        },
      },
      ...panel.workspaceTabs.map((file) => ({
        id: workspaceFileView(file),
        title: file.path,
        icon: <FileTypeIcon path={file.path} />,
        detail: file.repository,
        keywords: ["file", file.repository],
        run: () => {
          view(workspaceFileView(file));
        },
      })),
      ...panel.shellTabs.map((shell) => ({
        id: `shell:${shell.id}`,
        title: shell.title,
        icon: <TerminalIcon />,
        keywords: ["shell terminal"],
        run: () => {
          view(`shell:${shell.id}`);
        },
      })),
    );
  }
  if (!isMobile) {
    actions.push({
      id: "sidebar",
      title: "Toggle sidebar",
      icon: <SidebarSimpleIcon />,
      run: toggleSidebar,
      detail: (
        <DropdownMenuShortcut>
          <Kbd>{modifier}</Kbd> <Kbd>B</Kbd>
        </DropdownMenuShortcut>
      ),
    });
  }
  actions.push(
    { id: "chats", title: "All chats", icon: <ListIcon /> },
    { id: "chats?view=archived", title: "Archived chats", icon: <ArchiveIcon /> },
    { id: "pulls", title: "Pull requests", icon: <GitPullRequestIcon />, keywords: ["PRs"] },
    { id: "automations", title: "Automations", icon: <Repeat2Icon /> },
    { id: "usage", title: "Usage", icon: <ClockIcon />, keywords: ["cost tokens"] },
  );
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
