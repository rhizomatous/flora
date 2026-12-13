import { useLayoutEffect, useRef } from "react";

import {
  Button,
  CheckIcon,
  CircleIcon,
  CodeBlock,
  CodeBlockContent,
  CrossCircledIcon,
  SquareIcon,
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@flora/florets";

import type { Preparation } from "./chat-schemas";
import { formatDuration } from "./transcript";
import { useActivityClock } from "./use-activity-clock";

const traceStatus = {
  running: "running",
  failed: "error",
  ready: undefined,
  stopped: undefined,
} as const;

const finished = new Map([
  ["Checking devcontainer", "Checked devcontainer"],
  ["Reusing devcontainer", "Reused devcontainer"],
  ["Waiting for build", "Waited for build"],
  ["Preparing builder", "Prepared builder"],
  ["Downloading repository", "Downloaded repository"],
  ["Building devcontainer", "Built devcontainer"],
  ["Installing Flora", "Installed Flora"],
  ["Starting machine", "Started machine"],
  ["Checking out repository", "Checked out repository"],
  ["Running setup", "Ran setup"],
  ["Starting agent", "Started agent"],
]);

// Follow new lines until the reader scrolls back to inspect earlier output.
function StepOutput({ label, output }: { label: string; output: string }) {
  const log = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const node = log.current;
    if (node && output !== "" && follow.current) node.scrollTop = node.scrollHeight;
  }, [output]);
  return (
    <CodeBlock size="sm" className="my-1">
      <CodeBlockContent
        ref={log}
        className="max-h-64"
        wrap
        aria-label={`${label} output`}
        onScroll={({ currentTarget: node }) => {
          follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 4;
        }}
      >
        {output}
      </CodeBlockContent>
    </CodeBlock>
  );
}

function Step({
  step,
  state,
}: {
  step: Preparation["steps"][number];
  state: Preparation["outcome"];
}) {
  const failed = state === "failed";
  const running = state === "running";
  let icon = <CheckIcon />;
  if (failed) icon = <CrossCircledIcon />;
  if (running) icon = <CircleIcon />;
  if (state === "stopped") icon = <SquareIcon />;
  const line = (
    <TraceLine status={traceStatus[state]}>
      <TraceIcon>{icon}</TraceIcon>
      <TraceTitle>
        {state === "ready" ? (finished.get(step.label) ?? step.label) : step.label}
      </TraceTitle>
    </TraceLine>
  );
  if (step.output === undefined || step.output === "") return line;
  return (
    <TraceCollapsible defaultOpen={failed}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <StepOutput label={step.label} output={step.output} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

export function PreparationSummary({
  value,
  busy,
  failureReason,
  onRetry,
}: {
  value: Preparation;
  busy: boolean;
  failureReason: string;
  onRetry: (useDefault: boolean) => void;
}) {
  const { outcome, steps } = value;
  const running = outcome === "running";
  const failed = outcome === "failed";
  const ready = outcome === "ready";
  const now = useActivityClock(running);
  const elapsed = Math.max(0, (running ? now : value.ended) - value.started);
  let title = "Preparing environment";
  if (ready) title = "Prepared environment";
  if (failed) title = "Environment preparation failed";
  if (outcome === "stopped") title = "Preparation stopped";
  const duration = formatDuration(elapsed);
  const genericBuildAdvice = failureReason.startsWith("Could not build the devcontainer agent.");
  const hasOutput = (value.steps.at(-1)?.output ?? "").trim() !== "";
  return (
    <Trace data-testid="preparation">
      <TraceCollapsible key={outcome} defaultOpen={!ready}>
        <TraceCollapsibleTrigger>
          <TraceLine status={traceStatus[outcome]}>
            <TraceTitle>{title}</TraceTitle>
            {elapsed >= 1000 && <TraceDescription>{duration}</TraceDescription>}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="space-y-1.5 ps-3">
          {steps.map((step, i) => (
            <Step key={step.label} step={step} state={i === steps.length - 1 ? outcome : "ready"} />
          ))}
        </TraceCollapsibleContent>
      </TraceCollapsible>
      {failed && failureReason !== "" && !(genericBuildAdvice && hasOutput) && (
        <div role="status" className="text-xs text-muted-foreground">
          {failureReason}
        </div>
      )}
      {(failed || outcome === "stopped") && (
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              onRetry(false);
            }}
          >
            Retry
          </Button>
          {value.canDefault && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                onRetry(true);
              }}
            >
              Use Flora default
            </Button>
          )}
        </div>
      )}
    </Trace>
  );
}
