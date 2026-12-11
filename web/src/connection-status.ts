import { useEffect, useState } from "react";

/** Keeps brief polling failures quiet before exposing the shared connection state. */
export function useConnectionStatus(disconnected: boolean) {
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
  return disconnected && visible;
}
