/* oxlint-disable import/max-dependencies -- Collection rows use shared read and organization controls. */
import { useEffect, useState } from "react";

import {
  NativeSelect,
  Item,
  ItemContent,
  ItemTitle,
  ItemActions,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  ListGroup,
  Button,
  ButtonLink,
  PlusIcon,
  PinIcon,
  Skeleton,
} from "@flora/florets";

import { FolderActions, NewFolderButton } from "./chat-folders";
import { pinnedChats } from "./chat-organization";
import { ChatOrganizationActions } from "./chat-organization-actions";
import type { Chat } from "./chat-schemas";
import { chatStatus, chatStatuses } from "./chat-status";
import { useFolders } from "./folder-state";
import { ListPage, ListFilters, ListEmpty } from "./list-page";
import { MarkChatsRead, UnreadDot } from "./mark-chats-read";
import type { ProjectSummary } from "./project-schemas";
import { PullCount } from "./pull-links";
import { ShortcutTooltip } from "./shortcut-controls";
import { ariaShortcut, shortcuts } from "./shortcuts";
import { isChatSeen } from "./sidebar-status";

const filters = [{ id: "all", label: "All chats" }, ...chatStatuses] as const;
type Filter = (typeof filters)[number]["id"];

function ageLabel(updated: string, now: number) {
  const age = Math.max(0, now - Date.parse(updated));
  if (!Number.isFinite(age)) return "";
  if (age < 60_000) return "now";
  if (age < 3_600_000) return `${Math.floor(age / 60_000)}m`;
  if (age < 86_400_000) return `${Math.floor(age / 3_600_000)}h`;
  if (age < 604_800_000) return `${Math.floor(age / 86_400_000)}d`;
  return new Date(updated).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(new Date(updated).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  });
}

export function ChatList({
  list,
  projects,
  error,
  archived = false,
}: {
  list: Chat[] | undefined;
  projects: ProjectSummary[] | undefined;
  error: string;
  archived?: boolean;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  const { folders } = useFolders();
  const rows = (list ?? []).filter((chat) => (chat.Archived === true) === archived);
  const emptyMessage = archived ? "No archived chats." : "No chats yet.";
  const projectNames = new Map(projects?.map((item) => [item.id, item.name]));
  const groups = [
    { id: "pinned", name: "Pinned", folder: undefined },
    ...(folders ?? []).map((folder) => ({ id: `folder:${folder.id}`, name: folder.name, folder })),
    ...[...new Set(rows.map((chat) => chat.ProjectID))].map((id) => ({
      id,
      name: projectNames.get(id) ?? "Project",
      folder: undefined,
    })),
  ];
  const visible = rows
    .filter(
      (chat) =>
        (filter === "all" || chatStatus(chat).id === filter) &&
        (project === "" || chat.ProjectID === project) &&
        `${chat.Title} ${chat.PublicID} ${projectNames.get(chat.ProjectID) ?? ""} ${folders?.find((f) => f.id === chat.FolderID)?.name ?? ""}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .toSorted((a, b) => Date.parse(b.UpdatedAt) - Date.parse(a.UpdatedAt));
  return (
    <ListPage
      parents={archived ? [{ label: "Chats", href: "#chats" }] : []}
      title={archived ? "Archived chats" : "Chats"}
      searchLabel="Search chats"
      searchPlaceholder="Search chats, projects, or folders"
      closeSearchLabel="Close chat search"
      query={query}
      onQueryChange={setQuery}
      actions={
        <>
          <NewFolderButton />
          <MarkChatsRead chats={list === undefined ? undefined : visible} />
          <Tooltip>
            <Button
              variant="ghost"
              size="icon-sm"
              nativeButton={false}
              render={
                <TooltipTrigger
                  render={<a href="#chats/new" aria-label={shortcuts.newChat.title} />}
                />
              }
              aria-label={shortcuts.newChat.title}
              aria-keyshortcuts={ariaShortcut(shortcuts.newChat.binding)}
            >
              <PlusIcon />
            </Button>
            <ShortcutTooltip shortcut={shortcuts.newChat} />
          </Tooltip>
        </>
      }
      filters={
        <ListFilters
          label="Chat state"
          options={filters.map((option) => ({
            ...option,
            count:
              list === undefined
                ? undefined
                : rows.filter((chat) => option.id === "all" || chatStatus(chat).id === option.id)
                    .length,
          }))}
          value={filter}
          onChange={setFilter}
        >
          <div className="flex max-w-full flex-wrap items-center gap-3">
            <NativeSelect
              size="sm"
              className="w-36 shrink-0"
              aria-label="Chat collection"
              value={archived ? "archived" : "current"}
              onChange={(event) => {
                window.location.hash =
                  event.target.value === "archived" ? "chats?view=archived" : "chats";
              }}
            >
              <option value="current">Current chats</option>
              <option value="archived">Archived chats</option>
            </NativeSelect>
            <NativeSelect
              size="sm"
              aria-label="Project"
              value={project}
              onChange={(event) => {
                setProject(event.target.value);
              }}
              className="w-44 max-w-full shrink-0"
            >
              <option value="">All projects</option>
              {groups
                .filter((group) => !group.folder && group.id !== "pinned")
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </NativeSelect>
          </div>
        </ListFilters>
      }
    >
      {error !== "" && list !== undefined && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {list === undefined &&
        (error ? (
          <ListEmpty>
            <p>Couldn’t load chats</p>
          </ListEmpty>
        ) : (
          <div role="status" aria-label="Loading chats" className="space-y-4 py-4">
            {[0, 1, 2, 3].map((row) => (
              <Skeleton key={row} aria-hidden="true" className="h-10" />
            ))}
          </div>
        ))}
      {list !== undefined &&
        visible.length === 0 &&
        ((folders?.length ?? 0) === 0 ||
          query.trim() !== "" ||
          project !== "" ||
          filter !== "all") && (
          <ListEmpty>
            <p>{rows.length === 0 ? emptyMessage : "No chats match these filters."}</p>
            {rows.length === 0 && !archived ? (
              <ButtonLink href="#chats/new" className="mt-2">
                Start a chat
              </ButtonLink>
            ) : (
              <Button
                variant="link"
                className="mt-2"
                onClick={() => {
                  setFilter("all");
                  setProject("");
                  setQuery("");
                  if (archived && rows.length === 0) window.location.hash = "chats";
                }}
              >
                {archived && rows.length === 0 ? "View current chats" : "Show all chats"}
              </Button>
            )}
          </ListEmpty>
        )}
      <div className="space-y-2">
        {groups.map(({ id, name, folder }) => {
          if (list === undefined) return null;
          const chats =
            id === "pinned"
              ? pinnedChats(visible)
              : visible.filter(
                  (chat) =>
                    (folder
                      ? chat.FolderID === folder.id
                      : chat.ProjectID === id &&
                        ((chat.FolderID ?? "") === "" ||
                          folders?.some((row) => row.id === chat.FolderID) !== true)) &&
                    (chat.PinnedAt ?? "") === "",
                );
          if (chats.length === 0 && (!folder || query.trim() || project || filter !== "all")) {
            return null;
          }
          return (
            <ListGroup
              key={id}
              label={name}
              count={chats.length}
              listLabel={`${name} chats`}
              forceOpen={query.trim() !== ""}
              actions={folder ? <FolderActions folder={folder} /> : undefined}
            >
              {chats.length === 0 && (
                <li className="px-3 py-4 text-sm text-muted-foreground">
                  {!archived &&
                  rows.some((chat) => chat.FolderID === folder?.id && (chat.PinnedAt ?? "") !== "")
                    ? "Chats in this folder are pinned"
                    : `No ${archived ? "archived" : "current"} chats in this folder`}
                </li>
              )}
              {chats.map((chat) => {
                const status = chatStatus(chat, isChatSeen(chat));
                return (
                  <li key={chat.ID} className="flex min-w-0 items-center gap-1">
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Item
                            size="list"
                            className="min-w-0 flex-1"
                            render={
                              <a
                                href={`#chats/${chat.PublicID}`}
                                aria-label={`Open chat: ${chat.Title || chat.PublicID}`}
                              />
                            }
                            aria-label={`Open chat: ${chat.Title || chat.PublicID}`}
                            aria-description={chat.StatusReason || status.label}
                          />
                        }
                      >
                        <span
                          className="sidebar-status flex size-4 shrink-0 items-center justify-center"
                          data-tone={status.tone}
                          data-filled={status.filled || undefined}
                          data-pulse={status.pulse || undefined}
                          aria-hidden="true"
                        >
                          <span />
                        </span>
                        <ItemContent>
                          <ItemTitle className="group-data-[size=list]/item:flex">
                            {(chat.PinnedAt ?? "") !== "" && (
                              <PinIcon className="size-3 shrink-0 text-muted-foreground" />
                            )}
                            <span className="truncate">{chat.Title || "Untitled chat"}</span>
                            <UnreadDot seen={isChatSeen(chat)} />
                          </ItemTitle>
                          {folder && (
                            <span className="hidden max-w-32 truncate text-xs text-muted-foreground lg:block">
                              {projectNames.get(chat.ProjectID) ?? "Project"}
                            </span>
                          )}
                          <span className="flex shrink-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                            <span>{chat.PublicID}</span>
                            <span className="sm:w-20">{status.label}</span>
                          </span>
                        </ItemContent>
                        <ItemActions className="shrink-0 gap-3">
                          <span className="hidden w-16 sm:block">
                            <PullCount pulls={chat.pulls?.items ?? []} />
                          </span>
                          <time
                            dateTime={chat.UpdatedAt}
                            title={new Date(chat.UpdatedAt).toLocaleString()}
                            className="w-16 text-right text-xs text-muted-foreground tabular-nums"
                          >
                            {ageLabel(chat.UpdatedAt, now)}
                          </time>
                        </ItemActions>
                      </TooltipTrigger>
                      <TooltipContent>
                        <span className="min-w-0">
                          <span className="block">{chat.Title || "Untitled chat"}</span>
                          <span className="block">{chat.StatusReason || status.label}</span>
                        </span>
                      </TooltipContent>
                    </Tooltip>
                    <ItemActions className="shrink-0">
                      <ChatOrganizationActions chat={chat} />
                    </ItemActions>
                  </li>
                );
              })}
            </ListGroup>
          );
        })}
      </div>
    </ListPage>
  );
}
