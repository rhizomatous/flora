import { memo } from "react";

import { ChevronRightIcon, FileTypeIcon, FolderIcon } from "@flora/florets";

import { descendantKeys, useChatPanelState, workspaceFileView } from "./chat-panel-state";
import { WorkspaceActionMenu } from "./workspace-action-menu";
import { copyActions, openActions, type WorkspaceAction } from "./workspace-actions";

type RowProps = {
  chatID: string;
  repository: string;
  path: string;
  name?: string;
  folder?: boolean;
  extra?: boolean;
};

function FileRow({ chatID, repository, path, name, folder = false, extra }: RowProps) {
  const panel = useChatPanelState(chatID);
  const [state, update] = panel;
  const file = { repository, path };
  const root = path === ".";
  const key = root ? `collapsed:${workspaceFileView(file)}` : workspaceFileView(file);
  const marked = state.workspaceExpanded.includes(key);
  const expanded = root ? !marked : marked;
  const label = `Actions for ${root ? repository : `${repository}/${path}`}`;
  const actions: WorkspaceAction[] = folder ? folderActions() : openActions(panel, file);
  function folderActions(): WorkspaceAction[] {
    const descendants = new Set(descendantKeys(state.workspaceExpanded, repository, path));
    return [
      {
        label: expanded ? "Collapse" : "Expand",
        run: () => {
          update({
            workspaceExpanded: marked
              ? state.workspaceExpanded.filter((value) => value !== key)
              : [...state.workspaceExpanded, key],
          });
        },
      },
      {
        label: "Collapse descendants",
        disabled: descendants.size === 0,
        run: () => {
          update({
            workspaceExpanded: state.workspaceExpanded.filter((value) => !descendants.has(value)),
          });
        },
      },
    ];
  }

  let rowClass = "workspace-tree-row";
  if (root) rowClass = "workspace-tree-row font-medium";
  if (name === undefined) rowClass = "workspace-tree-row px-2!";
  const groups = [actions, copyActions(repository, path)];
  return (
    <div className="workspace-tree-item relative flex min-w-0 items-center rounded-md hover:bg-control-hover has-data-[popup-open]:bg-control-hover">
      <WorkspaceActionMenu
        label={label}
        groups={groups}
        trigger={
          <button
            type="button"
            aria-expanded={folder ? expanded : undefined}
            title={root ? repository : path}
            className={rowClass}
            onClick={actions[0]?.run}
          >
            {name !== undefined && (
              <span className="workspace-tree-caret">
                {folder && <ChevronRightIcon className={expanded ? "rotate-90" : ""} />}
              </span>
            )}
            {folder ? (
              <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <FileTypeIcon path={path} />
            )}
            <span className="truncate">{name ?? path}</span>
            {extra === true && <span className="ml-1 text-xs text-muted-foreground">extra</span>}
          </button>
        }
      />
      <WorkspaceActionMenu label={label} groups={groups} />
    </div>
  );
}

export const WorkspaceFileRow = memo(FileRow);
