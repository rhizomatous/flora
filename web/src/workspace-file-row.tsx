import { memo, useRef } from "react";
import { toast } from "sonner";

import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EllipsisIcon,
  FileTypeIcon,
} from "@flora/florets";

import { openWorkspaceFile, useChatPanelState, workspaceFileView } from "./chat-panel-state";

const menuClass = "w-52 max-w-[calc(100vw-24px)] pointer-coarse:[&_[role=menuitem]]:min-h-9!";

async function copyPath(path: string) {
  try {
    await navigator.clipboard.writeText(path);
    toast.success("Path copied");
  } catch {
    toast.error("Could not copy path.");
  }
}

function FileRow({
  chatID,
  repository,
  path,
  name,
}: {
  chatID: string;
  repository: string;
  path: string;
  name?: string;
}) {
  const [state, update] = useChatPanelState(chatID);
  const row = useRef<HTMLButtonElement>(null);
  const file = { repository, path };
  const view = workspaceFileView(file);
  const alreadyOpen = state.workspaceTabs.some((tab) => workspaceFileView(tab) === view);
  const fullPath = `${repository}/${path}`;
  const label = `Actions for ${fullPath}`;

  function open() {
    update((current) => openWorkspaceFile(current, file));
  }

  function actions(kind: "context" | "dropdown") {
    const Item = kind === "context" ? ContextMenuItem : DropdownMenuItem;
    const Separator = kind === "context" ? ContextMenuSeparator : DropdownMenuSeparator;
    return (
      <>
        <Item onClick={open}>Open</Item>
        <Item
          disabled={alreadyOpen}
          onClick={() => {
            update((current) => openWorkspaceFile(current, file, "background"));
          }}
        >
          Open in background tab
        </Item>
        <Separator />
        <Item
          onClick={() => {
            void copyPath(path);
          }}
        >
          Copy relative path
        </Item>
        <Item
          onClick={() => {
            void copyPath(fullPath);
          }}
        >
          Copy path with repository
        </Item>
      </>
    );
  }

  return (
    <div className="flex min-w-0 items-center gap-1 rounded-md has-data-[popup-open]:bg-control-hover">
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <button ref={row} type="button" aria-label={name ?? path} title={path} onClick={open} />
          }
          className={name === undefined ? "workspace-tree-row px-2!" : "workspace-tree-row"}
        >
          {name !== undefined && <span className="workspace-tree-caret" />}
          <FileTypeIcon path={path} />
          <span className="truncate">{name ?? path}</span>
        </ContextMenuTrigger>
        <ContextMenuContent className={menuClass} aria-label={label} finalFocus={row}>
          {actions("context")}
        </ContextMenuContent>
      </ContextMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground max-sm:size-8 pointer-coarse:size-8"
              aria-label={label}
            >
              <EllipsisIcon className="size-4" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className={menuClass}>
          {actions("dropdown")}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export const WorkspaceFileRow = memo(FileRow);
