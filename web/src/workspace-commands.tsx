import { useMemo, type ReactNode } from "react";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  SearchIcon,
  SquarePenIcon,
  FolderIcon,
  InboxIcon,
  Repeat2Icon,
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

import { useChatPanelState, workspaceFileView } from "./chat-panel-state";
import type { Chat } from "./chat-schemas";
import { chatStatus } from "./chat-status";
import { shortcuts, type Command } from "./shortcuts";
import { isChatSeen } from "./sidebar-status";

export type Action = Command & {
  title: string;
  icon: ReactNode;
  keywords?: string[];
  detail?: ReactNode;
};

export function useWorkspaceCommands({
  path,
  chats,
  visibleChats,
  focusView,
}: {
  path: string;
  chats: Chat[];
  visibleChats: Chat[];
  focusView: (selector: string) => void;
}) {
  const { toggleSidebar, isMobile, openMobile, setOpenMobile } = useSidebar();
  const route = path.split("?")[0];
  const current = chats.find((chat) => route === `chats/${chat.PublicID}`);
  const [panel, update] = useChatPanelState(current?.ID ?? "");
  const ordered = useMemo(
    () =>
      chats
        .filter((chat) => chat.Archived !== true)
        .toSorted((a, b) => Date.parse(b.UpdatedAt) - Date.parse(a.UpdatedAt)),
    [chats],
  );
  // Continue after the current chat so repeated jumps reach every waiting chat.
  const index = current ? ordered.indexOf(current) : -1;
  const next = index === -1 ? ordered : [...ordered.slice(index + 1), ...ordered.slice(0, index)];
  const waiting = next.find((chat) => chatStatus(chat).id === "waiting");
  const unread = next.find((chat) => !isChatSeen(chat));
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

  const actions: Action[] = [
    {
      id: "chats/new",
      shortcut: shortcuts.newChat,
      title: "New chat",
      icon: <SquarePenIcon />,
      keywords: ["start create"],
      ...(route === "chats/new" && {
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
      shortcut: shortcuts.waiting,
      title: "Next chat that needs you",
      icon: <InboxIcon />,
      keywords: ["waiting attention question"],
      disabled: !waiting,
      path: `chats/${waiting?.PublicID ?? ""}`,
    },
    {
      id: "unread",
      shortcut: shortcuts.unread,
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
        shortcut: shortcuts.reply,
        title: "Focus composer",
        icon: <MessageSquareIcon />,
        keywords: ["reply message follow up"],
        run: () => {
          view("chat");
        },
      },
      {
        id: "diffs",
        shortcut: shortcuts.diffs,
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
  if (current && panel.mainView === "files") {
    actions.push({
      id: "search-files",
      title: "Search workspace files",
      shortcut: shortcuts.searchFiles,
      icon: <SearchIcon />,
      run: () => {
        focusView("#workspace-file-search");
      },
    });
  }
  actions.push({
    id: "sidebar",
    shortcut: shortcuts.sidebar,
    title: "Toggle sidebar",
    icon: <SidebarSimpleIcon />,
    run: () => {
      if (isMobile) setOpenMobile(!openMobile);
      else toggleSidebar();
    },
  });
  if (route === "chats" || route === "chats/new" || current) {
    const position = current ? visibleChats.indexOf(current) : -1;
    const nextChat = visibleChats[position + 1] ?? visibleChats[0];
    const previousChat = visibleChats.at(position < 0 ? -1 : position - 1);
    actions.push(
      {
        id: "next",
        title: "Next chat",
        shortcut: shortcuts.next,
        icon: <ArrowDownIcon />,
        disabled: !nextChat || nextChat === current,
        path: `chats/${nextChat?.PublicID ?? ""}`,
      },
      {
        id: "previous",
        title: "Previous chat",
        shortcut: shortcuts.previous,
        icon: <ArrowUpIcon />,
        disabled: !previousChat || previousChat === current,
        path: `chats/${previousChat?.PublicID ?? ""}`,
      },
    );
  }
  if (current || route === "chats/new") {
    actions.push({
      id: "navigation",
      title: "Return to chat navigation",
      shortcut: shortcuts.navigation,
      icon: <ListIcon />,
      run: () => {
        focusView("#chats-heading");
      },
    });
  }
  actions.push(
    { id: "chats", title: "All chats", icon: <ListIcon /> },
    { id: "chats?view=archived", title: "Archived chats", icon: <ArchiveIcon /> },
    { id: "pulls", title: "Pull requests", icon: <GitPullRequestIcon />, keywords: ["PRs"] },
    { id: "automations", title: "Automations", icon: <Repeat2Icon /> },
    { id: "usage", title: "Usage", icon: <ClockIcon />, keywords: ["cost tokens"] },
  );
  return { actions, ordered, current };
}
