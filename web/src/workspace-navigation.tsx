import type { Chat } from "./chat-schemas";
import { useConnectionStatus } from "./connection-status";
import { useFolders } from "./folder-state";
import { Sidebar } from "./sidebar";
import { WorkspaceMenu } from "./workspace-menu";

/** Reports background read failures once, while keeping cached navigation available. */
export function WorkspaceNavigation({
  path,
  chats,
  feedError,
  busy,
  onExpired,
  onLogout,
}: {
  path: string;
  chats: Chat[] | undefined;
  feedError: string;
  busy: boolean;
  onExpired: () => void;
  onLogout: () => void;
}) {
  const { folders, error: folderError } = useFolders();
  const disconnected = useConnectionStatus(feedError !== "" || folderError !== "");
  let label = "Live updates unavailable";
  if (!feedError) {
    label = folders === undefined ? "Folders unavailable" : "Folder updates unavailable";
  }
  return (
    <>
      <div role="status" aria-label="Connection status" className="sr-only">
        {disconnected && (
          <span id="connection-status-message">
            {label}. {feedError ? "Reconnecting…" : "Retrying…"}
          </span>
        )}
      </div>
      <Sidebar
        path={path}
        chats={chats}
        chatsUnavailable={feedError !== ""}
        disconnected={disconnected}
        onExpired={onExpired}
      >
        <WorkspaceMenu
          busy={busy}
          connectionLabel={disconnected ? label : ""}
          onLogout={onLogout}
        />
      </Sidebar>
    </>
  );
}
