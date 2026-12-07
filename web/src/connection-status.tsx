import { useEffect, useState } from "react";

import { WifiOffIcon } from "@flora/florets";

/** Keeps brief polling failures quiet and announces a sustained outage once. */
export function ConnectionStatus({
  disconnected,
  reserveToggle,
}: {
  disconnected: boolean;
  reserveToggle: boolean;
}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(
      () => {
        setVisible(disconnected);
      },
      disconnected ? 3000 : 0,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [disconnected]);

  return (
    <div role="status" aria-label="Connection status" className="shrink-0">
      {disconnected && visible && (
        <div className="flex items-start gap-2 px-3 py-2 text-sm">
          {reserveToggle && <span className="sidebar-toggle-space" aria-hidden="true" />}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="flex items-center gap-2">
              <WifiOffIcon aria-hidden="true" className="size-4 shrink-0" />
              Live updates unavailable
            </span>
            <span className="text-muted-foreground">Reconnecting…</span>
          </div>
        </div>
      )}
    </div>
  );
}
