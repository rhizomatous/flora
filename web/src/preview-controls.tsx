import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import {
  Button,
  ChevronDownIcon,
  XIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@flora/florets";

const checks = [
  ["saved", "Saved scenario"],
  ["pending", "Pending"],
  ["success", "Passing"],
  ["failure", "Failing"],
  ["stale", "Previous head"],
] as const;
const stateSchema = z.object({
  playing: z.boolean(),
  checks: z.enum(["saved", "pending", "success", "failure", "stale"]),
});

function chatID() {
  const id = /^#chats\/([^/?]+)(?:\?.*)?$/.exec(window.location.hash)?.[1];
  return id === "new" ? undefined : id;
}

export function PreviewControls({ onHide }: { onHide: () => void }) {
  const [chat, setChat] = useState(chatID);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<z.infer<typeof stateSchema> | null>(null);

  useEffect(() => {
    function navigate() {
      setChat(chatID());
      setState(null);
      setOpen(false);
    }
    window.addEventListener("hashchange", navigate);
    return () => {
      window.removeEventListener("hashchange", navigate);
    };
  }, []);

  useEffect(() => {
    if (!open || chat === undefined) return;
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch(`/__preview/control?chat=${encodeURIComponent(chat ?? "")}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Could not load preview controls");
        const next = stateSchema.parse(await response.json());
        if (!controller.signal.aborted) setState(next);
      } catch {
        if (controller.signal.aborted) return;
        setOpen(false);
        toast.error("Could not load preview controls");
      }
    }
    void refresh();
    const interval = setInterval(() => {
      void refresh();
    }, 1000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [chat, open]);

  async function change(kind: "control" | "checks", value: string) {
    setOpen(false);
    if (chat === undefined) return;
    setBusy(true);
    const { hash } = window.location;
    const parameter = kind === "control" ? "action" : "state";
    try {
      const response = await fetch(
        `/__preview/${kind}?chat=${encodeURIComponent(chat)}&${parameter}=${value}`,
        { method: "POST" },
      );
      if (!response.ok) throw new Error("Could not update preview");
      if (kind === "control" && value === "restart" && window.location.hash === hash) {
        window.location.reload();
      }
    } catch {
      toast.error("Could not update preview");
    } finally {
      setBusy(false);
      setState(null);
    }
  }

  return (
    <nav
      aria-label="Preview controls"
      className="flex h-9 items-center justify-between gap-2 border-b border-border bg-surface-shell px-3"
    >
      <span className="text-xs text-muted-foreground">Demo</span>
      <div className="flex items-center gap-1">
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger render={<Button variant="ghost" size="xs" disabled={busy} />}>
            Preview <ChevronDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuItem
                disabled={chat === undefined || state === null}
                onClick={() => {
                  void change("control", "restart");
                }}
              >
                Replay chat
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={chat === undefined || state === null}
                onClick={() => {
                  void change("control", state?.playing === true ? "pause" : "play");
                }}
              >
                {state?.playing === true ? "Pause" : "Play"}
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup label="Checks">
              {checks.map(([value, label]) => (
                <DropdownMenuItem
                  key={value}
                  value={value}
                  data-checked={state?.checks === value}
                  disabled={chat === undefined || state === null}
                  onClick={() => {
                    void change("checks", value);
                  }}
                >
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Hide controls"
          title="Hide controls"
          onClick={() => {
            onHide();
          }}
        >
          <XIcon />
        </Button>
      </div>
    </nav>
  );
}
