import { useContext, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@flora/florets";

import { ChatIdentityContext } from "./chat-identity";
import type { Pull } from "./pull-schemas";
import { errorMessage, request } from "./request";

export function CIWatch({ pull, children }: { pull: Pull; children?: ReactNode }) {
  const chat = useContext(ChatIdentityContext);
  const [saving, setSaving] = useState(false);
  const { watch } = pull;
  if (!chat || pull.state !== "open") return null;
  const active = watch?.state === "watching" || watch?.state === "repairing";
  if (
    !active &&
    ((pull.headSHA ?? "") === "" ||
      (pull.headRef ?? "") === "" ||
      (pull.repository ?? "") === "" ||
      pull.headRepository !== pull.repository)
  ) {
    return null;
  }
  const labels = {
    watching: "Watching CI",
    repairing: `Fixing CI · Attempt ${watch?.attempts ?? 0}`,
    passed: "CI passed",
    attention: "CI needs attention",
    stopped: "",
  };
  const label = watch ? labels[watch.state] : "";
  const path = `chats/${encodeURIComponent(chat.ID)}/ci-watch`;
  async function update() {
    setSaving(true);
    try {
      await request(z.literal(true), path, {
        method: "POST",
        body: {
          action: active ? "stop" : "start",
          url: pull.url,
          head: pull.headSHA,
          revision: watch?.revision ?? "",
        },
      });
    } catch (error) {
      toast.error(errorMessage(error, "Could not update the CI watch."));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {label !== "" && <span className="font-medium text-foreground">{label}</span>}
        {children}
      </div>
      {watch?.state !== "passed" && (
        <Button
          variant="secondary"
          size="xs"
          disabled={saving}
          onClick={() => {
            void update();
          }}
        >
          {active ? "Stop watching" : "Watch and fix CI"}
        </Button>
      )}
      {watch?.reason !== undefined && <p className="basis-full wrap-anywhere">{watch.reason}</p>}
    </div>
  );
}
