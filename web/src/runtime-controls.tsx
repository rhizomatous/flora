import { useState } from "react";

import {
  DropdownButton,
  Button,
  CircleAlertIcon,
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
  RefreshCwIcon,
  DropdownMenuItem,
  ServerIcon,
  PlayIcon,
  SquareIcon,
} from "@flora/florets";

import { useChatPanelState } from "./chat-panel-state";
import { machineIssue, useRuntime } from "./runtime-state";

const labels = {
  stopped: "Asleep",
  starting: "Waking",
  running: "Awake",
  failed: "Asleep",
  missing: "Unavailable",
  unknown: "Unavailable",
};
const bytes = (value: number) =>
  `${(value / 2 ** 30).toLocaleString(undefined, { maximumFractionDigits: 2 })} GiB`;

/** Reads machine state separately from the saved conversation's status. */
export function MachinePopover({
  id,
  onStop,
  disabled,
  view,
}: {
  id: string;
  onStop?: () => void;
  view: "chat" | "files";
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [panel] = useChatPanelState(id);
  const { runtime, pending, error, now, act, refresh } = useRuntime(
    id,
    open || panel.mainView === view,
  );
  const state = pending === "wake" ? "starting" : runtime?.state;
  const fallback = error ? "Unavailable" : "Loading…";
  const label = state ? labels[state] : fallback;
  const problem = runtime ? machineIssue(runtime) : error;
  const issue = state === "starting" ? "" : problem;
  const running = state === "running";
  const sample = runtime?.usage;
  const age = (at: string) =>
    `${Math.max(0, Math.floor((now - new Date(at).getTime()) / 1000))}s ago`;
  const marker =
    state === "failed" ? (
      <CircleAlertIcon aria-hidden="true" className="size-3.5 text-amber-600 dark:text-amber-400" />
    ) : (
      <span
        className={`size-[5px] rounded-full ${running ? "bg-green-500" : "bg-muted-foreground"}`}
      />
    );
  let summary = "";
  if (runtime && (runtime.cpuLimit !== null || runtime.memoryLimit !== null)) {
    let cpu = "CPU unavailable";
    if (runtime.cpuLimit !== null) {
      cpu = runtime.cpuLimit === 0 ? "CPU uncapped" : `${runtime.cpuLimit} vCPU`;
    }
    let memory = "Memory unavailable";
    if (runtime.memoryLimit !== null) {
      memory =
        runtime.memoryLimit === 0 ? "Memory uncapped" : `${bytes(runtime.memoryLimit)} memory`;
    }
    summary = `Limits: ${cpu}, ${memory}`;
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <DropdownButton
            variant="tertiary"
            size="compact"
            className="composer-up [&_[data-slot=dropdown-chevron]]:rotate-180"
            aria-label={view === "files" ? "Workspace machine" : "Machine"}
            aria-description={issue ? `${label}. ${issue}` : label}
          >
            {view === "chat" && <ServerIcon />}
            {marker}
            <span className="florets-control-label">{label}</span>
          </DropdownButton>
        }
      />
      <PopoverContent
        side="top"
        align="start"
        className="w-80 max-w-[calc(100vw-24px)] text-[13px]"
      >
        <div className="space-y-1 leading-5">
          <div className="flex items-center justify-between gap-3">
            <PopoverTitle>Machine</PopoverTitle>
            <span
              className="flex items-center gap-1.5 text-muted-foreground"
              aria-live="polite"
              title={
                runtime
                  ? `State inspected ${age(runtime.observedAt)} (${runtime.observedAt})`
                  : undefined
              }
            >
              {marker}
              {label}
            </span>
          </div>
          {issue && (
            <p role="status" className="wrap-anywhere">
              {issue}
            </p>
          )}
          {summary && <p className="text-muted-foreground">{summary}</p>}
          {sample && (
            <p
              className="mt-1 text-xs text-muted-foreground"
              title={`Sampled ${sample.sampledAt}. CPU time is cumulative. Disk is the writable layer, excluding workspace and runtime mounts.`}
            >
              Used: CPU time {sample.cpuSeconds.toFixed(1)} s, Memory {bytes(sample.memoryBytes)},{" "}
              Disk layer {sample.diskBytes === null ? "unavailable" : bytes(sample.diskBytes)},{" "}
              {age(sample.sampledAt)}
            </p>
          )}
          {running && !sample && (
            <p className="text-xs text-muted-foreground" title={runtime?.collectionError}>
              Usage unavailable
            </p>
          )}
        </div>
        {(state === "unknown" || (!runtime && error)) && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void refresh();
            }}
          >
            <RefreshCwIcon />
            Refresh
          </Button>
        )}
        {(state === "stopped" || state === "failed") && (
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || !!pending}
            onClick={() => {
              setOpen(false);
              void act("wake");
            }}
          >
            <PlayIcon />
            Wake machine
          </Button>
        )}
        {(state === "starting" || state === "unknown") && (
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || (pending !== "" && pending !== "wake")}
            onClick={() => {
              setOpen(false);
              if (pending === "wake") void act("stop");
              else if (onStop) onStop();
              else void act("stop");
            }}
          >
            <SquareIcon />
            {pending === "wake" ? "Cancel wake and stop" : "Stop machine"}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Explicit stop remains available independently of the machine summary. */
export function StopMachineItem({ id }: { id: string }) {
  const { pending, act } = useRuntime(id, false);
  return (
    <DropdownMenuItem
      disabled={!!pending}
      onClick={() => {
        void act("stop");
      }}
    >
      <SquareIcon />
      {pending ? "Stopping machine…" : "Stop machine"}
    </DropdownMenuItem>
  );
}
