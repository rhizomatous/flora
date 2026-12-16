import { useRef, useState, type KeyboardEvent } from "react";

import {
  ScrollArea,
  Button,
  EmptyStatus,
  FilesIcon,
  Input,
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
  ServerIcon,
  FolderIcon,
  FileTypeIcon,
  ChevronRightIcon,
  SearchIcon,
  RefreshCwIcon,
  XIcon,
} from "@flora/florets";

import { openWorkspaceFile, useChatPanelState, workspaceFileView } from "./chat-panel-state";
import { RuntimeMenu } from "./runtime-controls";
import { ShortcutHint } from "./shortcut-controls";
import { shortcuts, ariaShortcut } from "./shortcuts";
import {
  listingSchema,
  repositoriesSchema,
  useWorkspaceResource,
  workspaceURL,
} from "./workspace-data";
import { WorkspaceSearch } from "./workspace-search";

type TreeProps = {
  chatID: string;
  repository: string;
  directory: string;
  active: boolean;
  revision: number;
  onExpired: () => void;
};

function parentFolder(target: HTMLButtonElement) {
  return target
    .closest(".workspace-tree-root, .workspace-tree-children")
    ?.parentElement?.querySelector<HTMLButtonElement>(":scope > button");
}

function DirectoryEntries({
  chatID,
  repository,
  directory,
  active,
  revision,
  onExpired,
}: TreeProps) {
  const [state, update] = useChatPanelState(chatID);
  const [offset, setOffset] = useState(0);
  const location = workspaceURL(chatID, { repository, path: directory }, { revision, offset });
  const { data: listing, error } = useWorkspaceResource(listingSchema, location, {
    active,
    onExpired,
  });
  const visible = listing?.entries;
  const folderPath = directory === "." ? repository : `${repository}/${directory}`;
  return (
    <>
      {error && (
        <li role="alert" className="px-3 py-2 text-sm text-destructive">
          {error}
        </li>
      )}
      {!listing && !error && (
        <li role="status" className="px-3 py-2 text-sm text-muted-foreground">
          Loading files…
        </li>
      )}
      {visible?.map((entry) => {
        const path = directory === "." ? entry.name : `${directory}/${entry.name}`;
        const file = { repository, path };
        const key = workspaceFileView(file);
        const expanded = state.workspaceExpanded.includes(key);
        const folder = entry.kind === "directory";
        const unsupported = entry.kind === "unsupported" || entry.kind === "symlink";
        return (
          <li key={entry.name} data-workspace-node>
            <button
              type="button"
              className="workspace-tree-row"
              aria-expanded={folder ? expanded : undefined}
              disabled={unsupported}
              title={path}
              onClick={() => {
                if (folder) {
                  update({
                    workspaceExpanded: expanded
                      ? state.workspaceExpanded.filter((value) => value !== key)
                      : [...state.workspaceExpanded, key],
                  });
                } else {
                  update(openWorkspaceFile(state, file));
                }
              }}
            >
              <span className="workspace-tree-caret">
                {folder && <ChevronRightIcon className={expanded ? "rotate-90" : ""} />}
              </span>
              {folder ? (
                <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <FileTypeIcon path={entry.name} />
              )}
              <span className="min-w-0 truncate">{entry.name}</span>
              {unsupported && (
                <span className="ml-auto pl-2 text-xs text-muted-foreground">
                  {entry.kind === "symlink" ? "Symlink" : "Unsupported"}
                </span>
              )}
            </button>
            {folder && expanded && (
              <ul className="workspace-tree-children">
                <DirectoryEntries
                  chatID={chatID}
                  repository={repository}
                  directory={path}
                  active={active}
                  revision={revision}
                  onExpired={onExpired}
                />
              </ul>
            )}
          </li>
        );
      })}
      {listing?.entries.length === 0 && (
        <li className="px-3 py-2 text-sm text-muted-foreground">This folder is empty.</li>
      )}
      {(offset > 0 || listing?.truncated === true) && (
        <li className="py-2">
          <Pagination aria-label={`${folderPath} pages`} className="justify-start">
            <PaginationContent className="flex-wrap">
              <PaginationItem>
                <PaginationPrevious
                  as="button"
                  size="compact"
                  disabled={offset === 0}
                  onClick={(event) => {
                    parentFolder(event.currentTarget)?.focus();
                    setOffset(Math.max(0, offset - 500));
                  }}
                />
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  as="button"
                  size="compact"
                  disabled={listing?.truncated !== true}
                  onClick={(event) => {
                    parentFolder(event.currentTarget)?.focus();
                    if (listing) setOffset(listing.nextOffset);
                  }}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </li>
      )}
    </>
  );
}

/** Native disclosure buttons keep nested folders reachable without moving the canvas. */
function treeKeys(event: KeyboardEvent<HTMLElement>) {
  const { target } = event;
  if (!(target instanceof HTMLButtonElement)) return;
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
  ];
  const index = buttons.indexOf(target);
  let next: HTMLButtonElement | undefined;
  if (event.key === "ArrowDown") next = buttons[index + 1];
  if (event.key === "ArrowUp") next = buttons[index - 1];
  if (event.key === "Home") next = buttons[0];
  if (event.key === "End") next = buttons.at(-1);
  if (event.key === "ArrowRight" && target.getAttribute("aria-expanded") === "false") {
    event.preventDefault();
    target.click();
  }
  if (event.key === "ArrowRight" && target.getAttribute("aria-expanded") === "true") {
    next =
      target.parentElement?.querySelector<HTMLButtonElement>(":scope > ul button:not(:disabled)") ??
      undefined;
  }
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    if (target.getAttribute("aria-expanded") === "true") target.click();
    else {
      next = parentFolder(target) ?? undefined;
    }
  }
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

export function WorkspaceFiles({
  chatID,
  active,
  onExpired,
}: {
  chatID: string;
  active: boolean;
  onExpired: () => void;
}) {
  const [state, update] = useChatPanelState(chatID);
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const url = `chats/${encodeURIComponent(chatID)}/workspace?revision=${revision}`;
  const { data, error } = useWorkspaceResource(repositoriesSchema, url, { active, onExpired });
  return (
    <section
      aria-label="Workspace files"
      className="flex h-full min-h-0 min-w-0 flex-col bg-surface-canvas"
    >
      <div className="workspace-search flex min-h-9 shrink-0 items-center gap-2 border-b px-3">
        <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <Input
          id="workspace-file-search"
          aria-keyshortcuts={ariaShortcut(shortcuts.searchFiles.binding)}
          ref={input}
          value={query}
          aria-label="Search workspace files"
          placeholder="Search files…"
          className="h-9 rounded-none border-0 bg-transparent! px-0 text-sm shadow-none focus-visible:ring-0"
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setQuery("");
              document
                .querySelector<HTMLButtonElement>('.chat-main-pane [data-workspace-view="files"]')
                ?.focus();
            }
          }}
        />
        {query !== "" && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Clear file search"
            onClick={() => {
              setQuery("");
              input.current?.focus();
            }}
          >
            <XIcon />
          </Button>
        )}
        <span className="hidden sm:inline">
          <ShortcutHint binding={shortcuts.searchFiles.binding} compact />
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Refresh files"
          title="Refresh files"
          onClick={() => {
            setRevision((value) => value + 1);
          }}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      <ScrollArea className="flex-1" contentClassName="flex min-h-full flex-col px-3 py-2 sm:px-4">
        <div className="mb-1.5 flex min-h-7 items-center gap-2 text-[13px]">
          <ServerIcon className="size-3.5 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">Workspace</span>
          <RuntimeMenu id={chatID} disabled={false} status active={active} />
        </div>
        {error && (
          <p role="alert" className="p-3 text-sm text-destructive">
            {error}
          </p>
        )}
        {!data && !error && (
          <p role="status" className="p-3 text-sm text-muted-foreground">
            Loading repositories…
          </p>
        )}
        {data?.repositories.length === 0 && (
          <EmptyStatus icon={<FilesIcon />}>No repositories in this workspace</EmptyStatus>
        )}
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Delegates arrow keys from the nested native disclosure buttons. */}
        <nav hidden={query.trim() !== ""} aria-label="Workspace file tree" onKeyDown={treeKeys}>
          {data?.repositories.map((repository) => {
            const root = workspaceFileView({ repository: repository.name, path: "." });
            const collapsed = state.workspaceExpanded.includes(`collapsed:${root}`);
            return (
              <section key={repository.name} aria-label={repository.name} className="mb-3">
                <button
                  type="button"
                  className="workspace-tree-row font-medium"
                  aria-expanded={!collapsed}
                  onClick={() => {
                    update({
                      workspaceExpanded: collapsed
                        ? state.workspaceExpanded.filter((value) => value !== `collapsed:${root}`)
                        : [...state.workspaceExpanded, `collapsed:${root}`],
                    });
                  }}
                >
                  <span className="workspace-tree-caret">
                    <ChevronRightIcon className={collapsed ? "" : "rotate-90"} />
                  </span>
                  <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{repository.name}</span>
                  {repository.role === "extra" && (
                    <span className="ml-1 text-xs text-muted-foreground">extra</span>
                  )}
                </button>
                {!collapsed && (
                  <ul className="workspace-tree-root">
                    <DirectoryEntries
                      key={`${repository.name}:${revision}`}
                      chatID={chatID}
                      repository={repository.name}
                      directory="."
                      active={active && query.trim() === ""}
                      revision={revision}
                      onExpired={onExpired}
                    />
                  </ul>
                )}
              </section>
            );
          })}
        </nav>
        {query.trim() !== "" &&
          data?.repositories.map((repository) => (
            <WorkspaceSearch
              key={repository.name}
              chatID={chatID}
              repository={repository.name}
              query={query.trim()}
              active={active}
              onExpired={onExpired}
            />
          ))}
      </ScrollArea>
    </section>
  );
}
