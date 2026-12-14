/* oxlint-disable import/max-dependencies -- Sidebar composes shared chat and folder actions with navigation. */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  Button,
  SidebarMenuSkeleton,
  InboxIcon,
  ChevronRightIcon,
  SearchIcon,
  XIcon,
  EllipsisIcon,
  PinIcon,
  FolderIcon,
  CheckIcon,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
} from "@flora/florets";

import { FolderActions } from "./chat-folders";
import { ChatOrganizationActions } from "./chat-organization-actions";
import type { Chat } from "./chat-schemas";
import { chatAge, chatStatus, chatStatuses } from "./chat-status";
import { ChatSummary } from "./chat-summary";
import { useFolders } from "./folder-state";
import { UnreadDot } from "./mark-chats-read";
import { PullCount } from "./pull-links";
import type { useSidebarChatGroups } from "./sidebar-chat-groups";
import { isChatSeen, useMarkChatsRead } from "./sidebar-status";
import { SidebarViewOptions } from "./sidebar-view-options";

type Project = { id: string; name: string };

function revealCurrentChat(row: HTMLLIElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

function ChatRow({
  chat,
  path,
  close,
  now,
  seen,
  projectName,
  details,
}: {
  chat: Chat;
  path: string;
  close: () => void;
  now: number;
  seen: boolean;
  projectName?: string | undefined;
  details: boolean;
}) {
  const status = chatStatus(chat, seen);
  const current = path.split("?")[0] === `chats/${chat.PublicID}`;
  const [summaryOpen, setSummaryOpen] = useState(false);
  return (
    <li
      className="florets-navigation-row"
      ref={current ? revealCurrentChat : undefined}
      data-active={current || undefined}
    >
      <HoverCard open={summaryOpen} onOpenChange={setSummaryOpen}>
        <HoverCardTrigger
          delay={500}
          render={
            <a
              href={`#chats/${chat.PublicID}`}
              aria-current={current ? "page" : undefined}
              className="florets-navigation-link"
              aria-label={
                details
                  ? undefined
                  : `${chat.Title || "Chat"}, ${status.label}${seen ? "" : ", unread activity"}`
              }
              onClick={() => {
                setSummaryOpen(false);
                close();
              }}
              onFocus={() => {
                setSummaryOpen(true);
              }}
            >
              {details && (
                <span
                  className="florets-navigation-icon sidebar-status"
                  aria-hidden="true"
                  data-tone={status.tone}
                  data-filled={status.filled || undefined}
                  data-pulse={status.pulse || undefined}
                >
                  <span />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className={`florets-navigation-title${!details && !seen ? " text-foreground" : ""}`}
                  >
                    {chat.Title || "Chat"}
                  </span>
                  {details && <UnreadDot seen={seen} />}
                </span>
                {details && (
                  <span className="florets-navigation-meta flex! flex-wrap items-center gap-x-2">
                    <span className="shrink-0">{chat.PublicID}</span>
                    {projectName !== undefined && (
                      <span className="max-w-28 truncate">{projectName}</span>
                    )}
                    <span>{status.label}</span>
                    <PullCount pulls={chat.pulls?.items ?? []} />
                  </span>
                )}
              </span>
              <time
                className="florets-navigation-age"
                dateTime={chat.UpdatedAt}
                title={new Date(chat.UpdatedAt).toLocaleString()}
              >
                {chatAge(chat.UpdatedAt, now)}
              </time>
            </a>
          }
        />
        <HoverCardContent
          side="right"
          align="start"
          density="compact"
          className="sidebar-chat-preview chat-summary-card"
        >
          <ChatSummary chat={chat} title={chat.Title || "Chat"} pulls={chat.pulls} now={now} />
        </HoverCardContent>
      </HoverCard>
      <div className="florets-navigation-actions">
        <ChatOrganizationActions chat={chat} />
      </div>
    </li>
  );
}

export function SidebarChats({
  projects,
  list,
  chats,
  unavailable,
  path,
  close,
  searching,
  setSearching,
}: {
  projects: Project[];
  list: ReturnType<typeof useSidebarChatGroups>;
  chats: Chat[] | undefined;
  unavailable: boolean;
  path: string;
  close: () => void;
  searching: boolean;
  setSearching: (value: boolean) => void;
}) {
  const folderTrigger = useRef<HTMLButtonElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const wasSearching = useRef(searching);
  useEffect(() => {
    if (wasSearching.current && !searching) searchTrigger.current?.focus();
    wasSearching.current = searching;
  }, [searching]);
  const focusSearch = useCallback((node: HTMLInputElement | null) => {
    node?.focus();
  }, []);
  const {
    query,
    setQuery,
    preferences,
    update,
    filter,
    projectFilter,
    activeFilters,
    pinned,
    groups,
    expanded: isExpanded,
  } = list;
  const { collapsed, grouping, status, unread, details } = preferences;
  const { openFolder } = useFolders();
  const setCollapsed = (value: string[] | ((ids: string[]) => string[])) => {
    update({ collapsed: typeof value === "function" ? value(collapsed) : value });
  };
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const resetFilters = () => {
    update({ status: "all", project: "", unread: false });
  };
  const {
    mark: markRead,
    disabled: readDisabled,
    busy: readBusy,
  } = useMarkChatsRead(
    chats === undefined ? undefined : [...pinned, ...groups.flatMap(({ rows }) => rows)],
  );
  return (
    <section aria-label="Chats" className="sidebar-chats px-2 py-4">
      <div className="sidebar-section-heading flex min-h-8 items-center ps-2 pe-0 text-xs text-subtle-foreground">
        {searching ? (
          <div className="sidebar-search flex min-w-0 flex-1 items-center gap-1.5">
            <SearchIcon />
            <input
              aria-label="Search chats"
              placeholder="Search chats"
              value={query}
              ref={focusSearch}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  setSearching(false);
                }
              }}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close chat search"
              onClick={() => {
                setQuery("");
                setSearching(false);
              }}
            >
              <XIcon />
            </Button>
          </div>
        ) : (
          <>
            <span className="flex-1">Chats</span>
            <Button
              variant="ghost"
              size="icon-sm"
              ref={searchTrigger}
              aria-label="Search chats"
              onClick={() => {
                setSearching(true);
              }}
            >
              <SearchIcon />
            </Button>
          </>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                ref={folderTrigger}
                variant="ghost"
                size="icon-sm"
                aria-label="Chat list options"
              >
                <EllipsisIcon />
              </Button>
            }
          />
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuItem
              onClick={() => {
                openFolder({ finalFocus: folderTrigger });
              }}
            >
              <FolderIcon />
              New folder
            </DropdownMenuItem>
            <DropdownMenuItem disabled={readDisabled} aria-busy={readBusy} onClick={markRead}>
              <CheckIcon />
              Mark all as read
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <SidebarViewOptions
              preferences={preferences}
              update={update}
              projects={projects}
              onSearch={() => {
                setSearching(true);
              }}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {activeFilters && (
        <div
          className="flex flex-wrap items-center gap-x-2 px-2 py-1 text-xs text-muted-foreground"
          role="status"
        >
          <span className="max-w-full break-words">
            {[
              chatStatuses.find((s) => s.id === status)?.label ?? "",
              projectFilter ? projects.find((p) => p.id === projectFilter)?.name : "",
              unread ? "Unread" : "",
            ]
              .filter(Boolean)
              .join(", ")}
          </span>
          <Button variant="link" size="sm" className="h-7 px-0 text-xs" onClick={resetFilters}>
            Clear filters
          </Button>
        </div>
      )}
      {chats === undefined &&
        (unavailable ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground" role="status">
            Couldn’t load chats
          </p>
        ) : (
          <div role="status" aria-label="Loading chats" className="py-2">
            {[0, 1, 2, 3].map((row) => (
              <SidebarMenuSkeleton key={row} showIcon aria-hidden="true" />
            ))}
          </div>
        ))}
      {pinned.length > 0 && (
        <section aria-label="Pinned" className="florets-navigation-group">
          <div className="florets-navigation-group-heading">
            <span className="flex min-w-0 items-center gap-[9px]">
              <PinIcon className="size-3.5 shrink-0" />
              <span className="truncate">Pinned</span>
              <span className="florets-navigation-count">{pinned.length}</span>
            </span>
            <button
              type="button"
              aria-label={`${isExpanded("pinned") ? "Collapse" : "Expand"} pinned chats`}
              aria-expanded={isExpanded("pinned")}
              disabled={!!filter}
              onClick={() => {
                if (!filter) {
                  setCollapsed((ids) =>
                    ids.includes("pinned")
                      ? ids.filter((id) => id !== "pinned")
                      : [...ids, "pinned"],
                  );
                }
              }}
            >
              <ChevronRightIcon className={isExpanded("pinned") ? "rotate-90" : ""} />
            </button>
          </div>
          {isExpanded("pinned") && (
            <ul>
              {pinned.map((chat) => (
                <ChatRow
                  key={chat.ID}
                  chat={chat}
                  details={details}
                  projectName={projects.find((p) => p.id === chat.ProjectID)?.name}
                  seen={isChatSeen(chat)}
                  path={path}
                  close={close}
                  now={now}
                />
              ))}
            </ul>
          )}
        </section>
      )}
      {groups.map(({ project, rows, folder }) => {
        if (chats === undefined) return null;
        const expanded = isExpanded(project.id);
        return (
          <section
            key={project.id}
            aria-label={project.name}
            className="florets-navigation-group"
            data-expanded={expanded}
          >
            <div
              className={`florets-navigation-group-heading${folder ? " sidebar-folder-heading" : ""}`}
            >
              {folder || grouping !== "project" ? (
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    className="flex min-h-7 w-full min-w-0 cursor-pointer items-center gap-[9px] text-left hover:text-foreground"
                    aria-label={`${expanded ? "Collapse" : "Expand"} ${folder ? "folder " : ""}${project.name}`}
                    aria-expanded={expanded}
                    disabled={!!filter}
                    onClick={() => {
                      if (filter) return;
                      setCollapsed((ids) =>
                        ids.includes(project.id)
                          ? ids.filter((id) => id !== project.id)
                          : [...ids, project.id],
                      );
                    }}
                  >
                    <FolderIcon className="size-3.5 shrink-0" />
                    <span className="min-w-0 truncate">{project.name}</span>
                    <span className="florets-navigation-count">{rows.length}</span>
                    <ChevronRightIcon
                      className={expanded ? "size-2.5 shrink-0 rotate-90" : "size-2.5 shrink-0"}
                    />
                  </button>
                </div>
              ) : (
                <a href={`#projects/${project.id}`} onClick={close}>
                  <InboxIcon />
                  <span className="truncate">{project.name}</span>
                  <span className="florets-navigation-count">{rows.length}</span>
                </a>
              )}
              {folder && (
                <span className="sidebar-folder-actions">
                  <FolderActions folder={folder} />
                </span>
              )}
              {!folder && grouping === "project" && (
                <button
                  type="button"
                  aria-label={`${expanded ? "Collapse" : "Expand"} ${project.name}`}
                  aria-expanded={expanded}
                  disabled={!!filter}
                  onClick={() => {
                    if (filter) return;
                    setCollapsed((ids) =>
                      ids.includes(project.id)
                        ? ids.filter((id) => id !== project.id)
                        : [...ids, project.id],
                    );
                  }}
                >
                  <ChevronRightIcon className={expanded ? "rotate-90" : ""} />
                </button>
              )}
            </div>
            {expanded && (
              <ul>
                {rows.map((chat) => (
                  <ChatRow
                    key={chat.ID}
                    chat={chat}
                    projectName={
                      folder || grouping !== "project"
                        ? projects.find((p) => p.id === chat.ProjectID)?.name
                        : undefined
                    }
                    details={details}
                    seen={isChatSeen(chat)}
                    path={path}
                    close={close}
                    now={now}
                  />
                ))}
                {rows.length === 0 && (
                  <li>
                    {folder ? (
                      <p className="sidebar-empty px-4 py-1.5 text-xs text-muted-foreground">
                        {chats.some(
                          (chat) =>
                            chat.FolderID === folder.id &&
                            chat.Archived !== true &&
                            (chat.PinnedAt ?? "") !== "",
                        )
                          ? "Chats in this folder are pinned"
                          : "No current chats in this folder"}
                      </p>
                    ) : (
                      <a
                        className="sidebar-empty block px-4 py-1.5 text-xs text-muted-foreground"
                        href={`#chats/new?project=${encodeURIComponent(project.id)}`}
                        onClick={close}
                      >
                        Start a chat
                      </a>
                    )}
                  </li>
                )}
              </ul>
            )}
          </section>
        );
      })}
      {chats !== undefined &&
        (filter || activeFilters) &&
        groups.every((g) => g.rows.length === 0) &&
        pinned.length === 0 && (
          <p className="sidebar-empty px-4 py-1.5 text-xs text-muted-foreground" role="status">
            No chats found.
          </p>
        )}
    </section>
  );
}
