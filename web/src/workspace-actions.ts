import { toast } from "sonner";

import {
  openWorkspaceFile,
  workspaceFileView,
  type WorkspaceFile,
  type useChatPanelState,
} from "./chat-panel-state";

type Panel = ReturnType<typeof useChatPanelState>;
export type WorkspaceAction = {
  label: string;
  disabled?: boolean;
  movesFocus?: boolean;
  run: () => void;
};

export function focusSelectedTab() {
  requestAnimationFrame(() => {
    const selected =
      document.querySelector<HTMLButtonElement>('.chat-main-pane [role="tab"][data-active]') ??
      document.querySelector<HTMLButtonElement>(".chat-main-pane .chat-title");
    selected?.focus();
  });
}

async function copyPath(path: string) {
  try {
    await navigator.clipboard.writeText(path);
    toast.success("Path copied");
  } catch {
    toast.error("Could not copy path.");
  }
}

export function copyActions(repository: string | undefined, path: string): WorkspaceAction[] {
  return [
    {
      label: "Copy relative path",
      run: () => {
        void copyPath(path);
      },
    },
    {
      label: "Copy path with repository",
      disabled: repository === undefined,
      run: () => {
        if (repository !== undefined) {
          void copyPath(path === "." ? repository : `${repository}/${path}`);
        }
      },
    },
  ];
}

export function openActions(
  [state, update]: Panel,
  file: WorkspaceFile | undefined,
  label = "Open",
): WorkspaceAction[] {
  return [
    {
      label,
      disabled: !file,
      movesFocus: true,
      run: () => {
        if (!file) return;
        // Reopening the active preview from a side panel won't rerun its focus effect.
        if (state.mainView === workspaceFileView(file)) focusSelectedTab();
        update((current) => ({
          ...openWorkspaceFile(current, file),
          open: current.open && !window.matchMedia("(max-width: 900px)").matches,
        }));
      },
    },
    {
      label: "Open in background tab",
      disabled:
        !file ||
        state.workspaceTabs.some(
          (tab) => tab.repository === file.repository && tab.path === file.path,
        ),
      run: () => {
        if (file) update((current) => openWorkspaceFile(current, file, "background"));
      },
    },
  ];
}

export function revealAction(update: Panel[1], file: WorkspaceFile | undefined): WorkspaceAction {
  return {
    label: "Reveal in file explorer",
    disabled: !file,
    movesFocus: true,
    run: () => {
      if (!file) return;
      update((current) => {
        const { repository, path } = file;
        const expanded = new Set(current.workspaceExpanded);
        expanded.delete(`collapsed:${workspaceFileView({ repository, path: "." })}`);
        for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
          expanded.add(workspaceFileView({ repository, path: path.slice(0, i) }));
        }
        return {
          filesOpen: true,
          mainView: "files",
          open: current.open && !window.matchMedia("(max-width: 900px)").matches,
          workspaceExpanded: [...expanded],
          workspaceReveal: file,
          workspaceTreeVersion: (current.workspaceTreeVersion ?? 0) + 1,
        };
      });
    },
  };
}
