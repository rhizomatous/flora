/* oxlint-disable import/max-dependencies -- Transcript rendering composes messages, tool details, todo lists, and linked chat activity. */
import { lazy, Suspense, useState } from "react";

import {
  ScrollArea,
  Alert,
  Button,
  ChevronRightIcon,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  LoadingIndicator,
  Marker,
  MarkerContent,
  MarkerIcon,
  Spinner,
  CrossCircledIcon,
  CopyIcon,
  CodeBlock,
  CodeBlockHeader,
  CodeBlockTitle,
  CodeBlockContent,
  Diff,
  FilesIcon,
  FileTypeIcon,
  FolderIcon,
  GitBranchIcon,
  TreeStructureIcon,
  GlobeIcon,
  Message as ChatMessage,
  MessageContent,
  MessageFooter,
  Link,
  Repeat2Icon,
  Bubble,
  BubbleContent,
  PencilIcon,
  SearchIcon,
  Settings2Icon,
  TerminalIcon,
  Trace,
  TraceIcon,
  TraceLine,
  TraceTitle,
  TraceDescription,
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceCollapsibleContent,
} from "@flora/florets";

import { AttachmentPreview } from "./attachment-preview";
import {
  type ChatAutomationRun,
  type Message,
  type Part,
  toolDisplayInputSchema,
} from "./chat-schemas";
import { SentContextReferences } from "./context-reference";
import { splitMessage } from "./context-schema";
import { ChangeCounts } from "./diff-files";
import { PullEventCard } from "./pull-links";
import type { Pull } from "./pull-schemas";
import { subagentSession } from "./subagent-state";
import { SubagentLink } from "./subagents";
import { TodoChecklist } from "./todo-checklist";
import { hasUnfinishedTodos } from "./todos";
import {
  extractPatchView,
  parseReadOutput,
  parseSearchOutput,
  parseTaskOutput,
  parseWriteInput,
} from "./tool-details";
import {
  formatDuration,
  isFailedPart,
  isLivePart,
  isVisiblePart,
  workTiming,
  type TranscriptRow,
  type WorkStep,
  type WorkTiming,
} from "./transcript";
import { useActivityClock } from "./use-activity-clock";
import {
  countEditedFiles,
  formatToolTitle,
  groupWorkHistory,
  isDirectoryRead,
  parseReasoningSummary,
  workGroupLabel,
  type WorkGroupKind,
} from "./work-steps";

const Markdown = lazy(async () => {
  const { ReplyMarkdown } = await import("./reply-markdown");
  return { default: ReplyMarkdown };
});

const SentMarkdown = lazy(async () => {
  const module = await import("./sent-markdown");
  return { default: module.SentMarkdown };
});

function ReplyText({ children }: { children: string }) {
  return (
    <Suspense fallback={<div className="whitespace-pre-wrap">{children}</div>}>
      <Markdown>{children}</Markdown>
    </Suspense>
  );
}

function AutomationSource({ run }: { run: ChatAutomationRun }) {
  const scheduled = new Date(run.scheduledAt);
  return (
    <>
      <Link
        href={`#automations/${run.automationID}`}
        aria-label={`Open automation: ${run.automationName}`}
        title={run.automationName}
        className="flex h-6 max-w-xs min-w-0 items-center gap-1.5 rounded-sm font-medium text-foreground/80 no-underline hover:text-foreground hover:underline"
      >
        <Repeat2Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{run.automationName}</span>
      </Link>
      {run.event !== undefined && (
        <Link href={run.eventURL} className="max-w-xs min-w-0 truncate" title={run.event}>
          {run.event}
        </Link>
      )}
      <time dateTime={run.scheduledAt} title={scheduled.toLocaleString()} className="shrink-0">
        {scheduled.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })}
      </time>
    </>
  );
}

export function ConversationMessage({
  message: m,
  automationRun,
  delegated = false,
  pullEvents,
}: {
  message: Message;
  automationRun?: ChatAutomationRun | undefined;
  delegated?: boolean;
  pullEvents?: { pull: Pull; opened: boolean }[] | undefined;
}) {
  const parts = m.Payload.parts.filter(isVisiblePart);
  const failure = m.Payload.info?.error ?? null;
  const [copyStatus, setCopyStatus] = useState("Copy");
  const copyText =
    parts
      .filter((part) => part.type === "text")
      .map((part) => part.text ?? "")
      .join("\n\n") || m.Text;
  const references = m.Payload.references ?? [];
  const context = splitMessage(m.Text, references);
  const messageParts = parts.length > 0 ? parts : [{ type: "text", text: m.Text }];
  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Could not copy");
    }
  }

  if (m.Role === "user" && m.RequestID?.startsWith("ci-repair:") === true) {
    return (
      <details className="min-w-0 text-xs text-muted-foreground">
        <summary className="w-fit cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
          Automatic CI repair
        </summary>
        <p className="mt-2 wrap-anywhere whitespace-pre-wrap">{m.Text}</p>
      </details>
    );
  }
  const sender = delegated ? "Parent agent" : "You";
  const copyButton = copyText !== "" && (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="w-fit text-xs text-muted-foreground focus-visible:ring-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:pointer-events-none md:opacity-0 md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100 md:group-hover:pointer-events-auto md:group-hover:opacity-100"
      onClick={() => {
        void copy();
      }}
      aria-label="Copy message"
      title={copyStatus}
    >
      <CopyIcon className="size-3" aria-hidden="true" />
      <span role="status" className={copyStatus === "Copy" ? "sr-only" : ""}>
        {copyStatus}
      </span>
    </Button>
  );

  return (
    <div className="group relative min-w-0">
      <ChatMessage align={m.Role === "user" ? "end" : "start"}>
        <MessageContent>
          <span className="sr-only">
            {m.Role === "user" ? (automationRun ? "Automation" : sender) : "Flora"}
          </span>
          {(parts.length > 0 || m.Text !== "") && (
            <Bubble variant={m.Role === "user" ? "muted" : "ghost"}>
              <BubbleContent className="chat-message-body space-y-2.5 text-sm leading-5">
                {messageParts.map((part, index) =>
                  m.Role === "user" && part.type === "text" ? (
                    <Suspense
                      key={part.id ?? index}
                      fallback={<div className="whitespace-pre-wrap">{part.text}</div>}
                    >
                      <SentMarkdown
                        parts={part.text === m.Text ? context.parts : []}
                        references={references}
                      >
                        {part.text ?? ""}
                      </SentMarkdown>
                    </Suspense>
                  ) : (
                    <MessagePart key={part.id ?? index} part={part} user={m.Role === "user"} />
                  ),
                )}
              </BubbleContent>
            </Bubble>
          )}
          {m.Payload.command && (
            <span aria-label="Sent command" className="text-xs text-muted-foreground">
              Command /{m.Payload.command.name}
            </span>
          )}
          {context.separate.length > 0 && (
            <SentContextReferences separate={context.separate} references={references} />
          )}
          {pullEvents?.map(({ pull, opened }) => (
            <PullEventCard key={pull.url} pull={pull} opened={opened} />
          ))}
          {failure !== null && (
            <Alert variant="destructive" role="alert">
              <pre className="text-sm break-words whitespace-pre-wrap">
                {JSON.stringify(failure, null, 2)}
              </pre>
            </Alert>
          )}
          {automationRun ? (
            <MessageFooter className="gap-3 px-0 font-normal">
              <AutomationSource run={automationRun} />
              {copyButton}
            </MessageFooter>
          ) : (
            copyButton
          )}
        </MessageContent>
      </ChatMessage>
    </div>
  );
}

export function ConversationActivity({
  row,
}: {
  row: Exclude<TranscriptRow, { kind: "message" }>;
}) {
  if (row.kind === "work") {
    return (
      <WorkSummary steps={row.steps} active={row.active} failed={row.failed} timing={row.timing} />
    );
  }
  if (row.status === "running") {
    return (
      <Marker variant="separator" role="status">
        <MarkerIcon>
          <Spinner />
        </MarkerIcon>
        <MarkerContent>Compacting context</MarkerContent>
      </Marker>
    );
  }
  const label = row.status === "completed" ? "Context compacted" : "Context summary";
  if (row.summary === "") {
    return (
      <Marker variant="separator">
        <MarkerContent>{label}</MarkerContent>
      </Marker>
    );
  }
  return (
    <Collapsible>
      <Marker variant="separator">
        <MarkerContent>
          <CollapsibleTrigger className="group inline-flex items-center gap-1 rounded-sm px-1 py-1 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            {label}
            <ChevronRightIcon aria-hidden="true" className="group-aria-expanded:rotate-90" />
          </CollapsibleTrigger>
        </MarkerContent>
      </Marker>
      <CollapsibleContent className="chat-message-body mt-2 border-s-2 border-border ps-3 text-sm leading-5">
        <ReplyText>{row.summary}</ReplyText>
      </CollapsibleContent>
    </Collapsible>
  );
}

function WorkSummary({
  steps,
  active,
  failed,
  timing: recordedTiming,
}: {
  steps: WorkStep[];
  active: boolean;
  failed: boolean;
  timing?: WorkTiming | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState<Map<string, boolean>>(() => new Map());
  const latestTodo = steps.find((step) => step.todo?.latest === true);
  const history = steps.filter((step) => step !== latestTodo);
  const groupedHistory = groupWorkHistory(history);
  function stepDetails(step: WorkStep) {
    const expansionKey = step.todo?.latest === true ? `latest:${step.id}` : step.id;
    const expanded =
      expandedSteps.get(expansionKey) ??
      (step.todo?.latest === true && hasUnfinishedTodos(step.todo.items));
    function onExpandedChange(nextOpen: boolean) {
      setExpandedSteps((current) => new Map(current).set(expansionKey, nextOpen));
    }
    return (
      <div key={step.id} data-step-id={step.id}>
        {step.todo ? (
          <TodoChecklist todos={step.todo.items} open={expanded} onOpenChange={onExpandedChange} />
        ) : (
          <MessagePart
            part={step.part}
            user={false}
            live={active}
            expanded={expanded}
            onExpandedChange={onExpandedChange}
          />
        )}
      </div>
    );
  }
  const timing = recordedTiming ?? workTiming(steps, active);
  const now = useActivityClock(active && timing !== undefined);
  const failures = steps.filter((step) => isFailedPart(step.part)).length;
  const editedFiles = countEditedFiles(history);
  const subagentCount = new Set(
    steps
      .map((step) => subagentSession(step.part))
      .filter((id): id is string => id !== undefined && id !== ""),
  ).size;
  const actionCount = groupedHistory.filter(
    (item) => item.kind === "group" || item.step.part.type !== "reasoning",
  ).length;
  const stepCount = actionCount > 0 ? actionCount : groupedHistory.length;
  const hasRunning = active && history.some((step) => isLivePart(step.part));
  const currentOnly = hasRunning && !open;
  const elapsed = timing
    ? formatDuration(Math.max(0, (timing.end ?? now) - timing.start))
    : undefined;
  let title = elapsed === undefined ? "Work details" : `Worked for ${elapsed}`;
  if (active) title = elapsed === undefined ? "Working" : `Working for ${elapsed}`;
  return (
    <div data-slot="work-summary" className="space-y-2">
      {groupedHistory.length > 0 && (
        <Trace>
          <TraceCollapsible open={open} onOpenChange={setOpen}>
            <TraceCollapsibleTrigger>
              <TraceLine status={failed ? "error" : undefined}>
                <TraceTitle>{title}</TraceTitle>
                <TraceDescription>
                  {stepCount} {stepCount === 1 ? "step" : "steps"}
                  {editedFiles > 0 &&
                    `, ${editedFiles} ${editedFiles === 1 ? "file" : "files"} edited`}
                  {subagentCount > 0 &&
                    `, ${subagentCount} ${subagentCount === 1 ? "subagent" : "subagents"}`}
                  {failures > 0 && (
                    <>
                      {", "}
                      <span className="inline-flex items-center gap-1 text-destructive">
                        {failures} failed
                        <CrossCircledIcon aria-hidden="true" className="size-3.5 shrink-0" />
                      </span>
                    </>
                  )}
                </TraceDescription>
              </TraceLine>
            </TraceCollapsibleTrigger>
            <TraceCollapsibleContent
              className="space-y-2"
              showWhenClosed={hasRunning}
              aria-label={currentOnly ? "Current activity" : undefined}
            >
              {groupedHistory.map((item, index) => {
                if (currentOnly && (item.kind === "group" || !isLivePart(item.step.part))) {
                  return null;
                }
                if (item.kind === "step") {
                  const isPhaseHeading =
                    index > 0 &&
                    item.step.part.type === "reasoning" &&
                    parseReasoningSummary(item.step.part.text ?? "").headline !== undefined;
                  return isPhaseHeading ? (
                    <div key={item.step.id} className="pt-1.5">
                      {stepDetails(item.step)}
                    </div>
                  ) : (
                    stepDetails(item.step)
                  );
                }
                const groupTiming = workTiming(item.steps, false);
                const groupExpanded = expandedSteps.get(item.id) ?? false;
                const label = workGroupLabel(item.groupKind, item.steps);
                const showStepCount = item.groupKind === "environment" || item.groupKind === "git";
                return (
                  <div key={item.id} data-step-id={item.id}>
                    <Trace>
                      <TraceCollapsible
                        open={groupExpanded}
                        onOpenChange={(nextOpen) => {
                          setExpandedSteps((current) => new Map(current).set(item.id, nextOpen));
                        }}
                      >
                        <TraceCollapsibleTrigger>
                          <TraceLine>
                            <WorkGroupIcon kind={item.groupKind} steps={item.steps} />
                            <TraceTitle>{label}</TraceTitle>
                            {showStepCount && (
                              <TraceDescription>{item.steps.length} steps</TraceDescription>
                            )}
                            {groupTiming?.end !== undefined && (
                              <ActivityDuration start={groupTiming.start} end={groupTiming.end} />
                            )}
                          </TraceLine>
                        </TraceCollapsibleTrigger>
                        <TraceCollapsibleContent className="space-y-2">
                          {item.steps.map((step) => stepDetails(step))}
                        </TraceCollapsibleContent>
                      </TraceCollapsible>
                    </Trace>
                  </div>
                );
              })}
            </TraceCollapsibleContent>
          </TraceCollapsible>
        </Trace>
      )}
      {latestTodo && stepDetails(latestTodo)}
      {active && !open && !hasRunning && (
        <div aria-label="Current activity">
          <LoadingIndicator aria-label="Working" className="text-muted-foreground" />
        </div>
      )}
    </div>
  );
}

function MessagePart({
  part: p,
  user,
  live = false,
  expanded,
  onExpandedChange,
}: {
  part: Part;
  user: boolean;
  live?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  if (p.type === "file" && user && p.url !== undefined) {
    const match = /^\/api\/attachments\/([a-zA-Z0-9-]+)\/content$/u.exec(p.url);
    if (match?.[1] !== undefined) {
      return (
        <AttachmentPreview
          file={{
            id: match[1],
            name: p.filename ?? "Attachment",
            mime: p.mime ?? "application/octet-stream",
            size: 0,
            projectID: "",
            createdAt: "",
          }}
          description="Open attachment"
        />
      );
    }
  }
  if (p.type === "text") {
    return <ReplyText>{p.text ?? ""}</ReplyText>;
  }
  if (p.type === "reasoning") {
    const defaultLabel = live && p.time?.end === undefined ? "Thinking" : "Reasoning";
    if ((p.text ?? "").trim() === "") {
      return (
        <Trace>
          <TraceLine status={live && p.time?.end === undefined ? "running" : undefined}>
            <TraceTitle>{defaultLabel}</TraceTitle>
            {(live || p.time?.end !== undefined) && (
              <ActivityDuration start={p.time?.start} end={p.time?.end} />
            )}
          </TraceLine>
        </Trace>
      );
    }
    const { headline, body } = parseReasoningSummary(p.text ?? "");
    const label = headline ?? defaultLabel;
    if (body === "") {
      return (
        <Trace>
          <TraceLine status={live && p.time?.end === undefined ? "running" : undefined}>
            <TraceTitle
              className={headline === undefined ? undefined : "font-medium text-foreground/85"}
            >
              {label}
            </TraceTitle>
            {(live || p.time?.end !== undefined) && (
              <ActivityDuration start={p.time?.start} end={p.time?.end} />
            )}
          </TraceLine>
        </Trace>
      );
    }
    return (
      <Trace>
        <TraceCollapsible
          open={expanded ?? localOpen}
          onOpenChange={onExpandedChange ?? setLocalOpen}
        >
          <TraceCollapsibleTrigger>
            <TraceLine>
              <TraceTitle
                className={headline === undefined ? undefined : "font-medium text-foreground/85"}
              >
                {label}
              </TraceTitle>
              {(live || p.time?.end !== undefined) && (
                <ActivityDuration start={p.time?.start} end={p.time?.end} />
              )}
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent className="chat-message-body space-y-2">
            <ReplyText>{body}</ReplyText>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
    );
  }
  if (p.type === "tool") {
    const error = p.state?.error ?? "";
    const status = p.state?.status;
    let description = status;
    if (!live && isLivePart(p)) description = "Incomplete";
    if (error !== "" || status === "error") description = "Failed";
    let traceStatus: "error" | "running" | "pending" | undefined;
    if (error !== "" || status === "error") traceStatus = "error";
    else if (live && (status === "running" || status === "pending")) traceStatus = status;
    const hasSubagent = subagentSession(p) !== undefined;
    return (
      <Trace>
        <TraceCollapsible
          open={expanded ?? localOpen}
          onOpenChange={onExpandedChange ?? setLocalOpen}
        >
          {hasSubagent ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] leading-5">
              <span className="inline-flex shrink-0 items-center gap-1.5 text-muted-foreground">
                <TraceIcon>
                  <TreeStructureIcon />
                </TraceIcon>
                <SubagentLink part={p} />
              </span>
              <TraceCollapsibleTrigger>
                <TraceLine status={traceStatus}>
                  <TraceTitle>{formatToolTitle(p)}</TraceTitle>
                  <TraceDescription>{description}</TraceDescription>
                  {(live || p.state?.time?.end !== undefined) && (
                    <ActivityDuration start={p.state?.time?.start} end={p.state?.time?.end} />
                  )}
                </TraceLine>
              </TraceCollapsibleTrigger>
            </div>
          ) : (
            <TraceCollapsibleTrigger>
              <TraceLine status={traceStatus}>
                <ToolStepIcon part={p} />
                <TraceTitle>{formatToolTitle(p)}</TraceTitle>
                <TraceDescription>{description}</TraceDescription>
                {(live || p.state?.time?.end !== undefined) && (
                  <ActivityDuration start={p.state?.time?.start} end={p.state?.time?.end} />
                )}
              </TraceLine>
            </TraceCollapsibleTrigger>
          )}
          <TraceCollapsibleContent className="space-y-2">
            <ToolDetails part={p} />
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
    );
  }
  return (
    <Trace>
      <TraceCollapsible
        open={expanded ?? localOpen}
        onOpenChange={onExpandedChange ?? setLocalOpen}
      >
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceTitle>{p.type}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <pre className="text-xs break-words whitespace-pre-wrap">
            {JSON.stringify(p, null, 2)}
          </pre>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

function ToolError({ error }: { error: string }) {
  if (error === "") return null;
  return (
    <CodeBlock size="sm" variant="destructive" role="alert">
      <CodeBlockContent wrap className="max-h-96">
        {error}
      </CodeBlockContent>
    </CodeBlock>
  );
}

function ToolDetails({ part }: { part: Part }) {
  const error = part.state?.error ?? "";

  if (part.tool === "apply_patch" || part.tool === "edit") {
    const { files, sections } = extractPatchView(part);
    if (files.length > 0 || sections.length > 0) {
      return (
        <>
          {files.map((file) => (
            <div
              key={`${file.path}:${file.status ?? ""}:${file.patch}`}
              className="overflow-hidden rounded-lg border border-border bg-surface-panel"
            >
              <div className="flex min-w-0 items-center gap-2 border-b border-border bg-muted/30 px-2.5 py-1 text-xs">
                <FileTypeIcon path={file.path} />
                <span className="min-w-0 truncate font-medium text-foreground">{file.path}</span>
                {file.status !== undefined && file.status !== "updated" && (
                  <span className="shrink-0 text-muted-foreground capitalize">{file.status}</span>
                )}
                <ChangeCounts additions={file.additions} deletions={file.deletions} />
              </div>
              <ScrollArea viewportClassName="max-h-96">
                <Diff patch={file.patch} path={file.path} />
              </ScrollArea>
            </div>
          ))}
          {sections.map((section) => (
            <CodeBlock key={`${section.path}:${section.status ?? ""}:${section.body}`} size="sm">
              <CodeBlockHeader className={section.body === "" ? "pb-2.5" : undefined}>
                <CodeBlockTitle className="flex items-center gap-1.5">
                  <FileTypeIcon path={section.path} />
                  <span className="truncate">{section.path}</span>
                </CodeBlockTitle>
                {section.status !== undefined && section.status !== "updated" && (
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground capitalize">
                    {section.status}
                  </span>
                )}
              </CodeBlockHeader>
              {section.body !== "" && (
                <CodeBlockContent wrap className="max-h-96">
                  {section.body}
                </CodeBlockContent>
              )}
            </CodeBlock>
          ))}
          <ToolError error={error} />
        </>
      );
    }
  }

  const read = parseReadOutput(part);
  if (read !== undefined) {
    return (
      <>
        <CodeBlock size="sm">
          <CodeBlockHeader className={read.content === "" ? "pb-2.5" : undefined}>
            <CodeBlockTitle className="flex items-center gap-1.5">
              {read.kind === "directory" ? (
                <FolderIcon aria-hidden="true" className="me-0!" />
              ) : (
                <FileTypeIcon path={read.path} />
              )}
              <span className="truncate">{read.path}</span>
            </CodeBlockTitle>
            {read.note !== undefined && (
              <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                {read.note}
              </span>
            )}
          </CodeBlockHeader>
          {read.content !== "" && (
            <CodeBlockContent
              wrap={read.kind === "directory" || !read.lineNumbers}
              lineNumbers={read.lineNumbers}
              startLine={read.startLine}
              className="max-h-96"
            >
              {read.content}
            </CodeBlockContent>
          )}
        </CodeBlock>
        <ToolError error={error} />
      </>
    );
  }

  const task = parseTaskOutput(part);
  if (task !== undefined) {
    return (
      <>
        {task.prompt !== undefined && (
          <div className="rounded-lg border border-border bg-surface-panel px-2.5 py-2 text-xs whitespace-pre-wrap text-muted-foreground">
            {task.prompt}
          </div>
        )}
        {task.result !== "" && (
          <div className="chat-message-body space-y-2 rounded-lg border border-border bg-surface-panel px-3 py-2.5 text-sm text-foreground">
            <ReplyText>{task.result}</ReplyText>
          </div>
        )}
        <ToolError error={error} />
      </>
    );
  }

  const search = parseSearchOutput(part);
  if (search !== undefined) {
    const headerParts = [
      search.pattern,
      search.path === undefined ? undefined : `in ${search.path}`,
    ].filter((item): item is string => item !== undefined);
    const headerLabel = headerParts.join(" ") || (part.tool ?? "Search");
    return (
      <>
        <CodeBlock size="sm">
          <CodeBlockHeader className={search.output === "" ? "pb-2.5" : undefined}>
            <CodeBlockTitle>{headerLabel}</CodeBlockTitle>
            {search.count !== undefined && (
              <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                {search.count} {search.count === 1 ? "match" : "matches"}
              </span>
            )}
          </CodeBlockHeader>
          {search.output !== "" && (
            <CodeBlockContent wrap className="max-h-96 text-muted-foreground">
              {search.output}
            </CodeBlockContent>
          )}
        </CodeBlock>
        <ToolError error={error} />
      </>
    );
  }

  const written = parseWriteInput(part);
  if (written !== undefined) {
    return (
      <>
        <CodeBlock size="sm">
          <CodeBlockHeader className={written.content === "" ? "pb-2.5" : undefined}>
            <CodeBlockTitle className="flex items-center gap-1.5">
              <FileTypeIcon path={written.path} />
              <span className="truncate">{written.path}</span>
            </CodeBlockTitle>
          </CodeBlockHeader>
          {written.content !== "" && (
            <CodeBlockContent lineNumbers className="max-h-96">
              {written.content}
            </CodeBlockContent>
          )}
        </CodeBlock>
        <ToolError error={error} />
      </>
    );
  }

  const command =
    part.tool === "bash" ? toolDisplayInputSchema.parse(part.state?.input).command : undefined;
  const output = part.state?.output ?? "";
  return (
    <>
      <CodeBlock size="sm">
        <CodeBlockContent wrap className="max-h-96">
          {command ?? JSON.stringify(part.state?.input, null, 2)}
        </CodeBlockContent>
        {output !== "" && (
          <CodeBlockContent wrap className="max-h-96 border-t text-muted-foreground">
            {output}
          </CodeBlockContent>
        )}
      </CodeBlock>
      <ToolError error={error} />
    </>
  );
}

function ToolStepIcon({ part }: { part: Part }) {
  if (part.tool === "bash") {
    return (
      <TraceIcon>
        <TerminalIcon />
      </TraceIcon>
    );
  }
  if (part.tool === "read") {
    return <TraceIcon>{isDirectoryRead(part) ? <FolderIcon /> : <FilesIcon />}</TraceIcon>;
  }
  if (part.tool === "glob" || part.tool === "list") {
    return (
      <TraceIcon>
        <FolderIcon />
      </TraceIcon>
    );
  }
  if (part.tool === "grep") {
    return (
      <TraceIcon>
        <SearchIcon />
      </TraceIcon>
    );
  }
  if (part.tool === "apply_patch" || part.tool === "edit" || part.tool === "write") {
    return (
      <TraceIcon>
        <PencilIcon />
      </TraceIcon>
    );
  }
  if (part.tool === "webfetch") {
    return (
      <TraceIcon>
        <GlobeIcon />
      </TraceIcon>
    );
  }
  if (part.tool === "task") {
    return (
      <TraceIcon>
        <TreeStructureIcon />
      </TraceIcon>
    );
  }
  return null;
}

function WorkGroupIcon({ kind, steps }: { kind: WorkGroupKind; steps: readonly WorkStep[] }) {
  if (kind === "checks") {
    return (
      <TraceIcon>
        <TerminalIcon />
      </TraceIcon>
    );
  }
  if (kind === "git") {
    return (
      <TraceIcon>
        <GitBranchIcon />
      </TraceIcon>
    );
  }
  if (kind === "environment") {
    return (
      <TraceIcon>
        <Settings2Icon />
      </TraceIcon>
    );
  }
  const allFileReads = steps.every(
    (step) => step.part.tool === "read" && !isDirectoryRead(step.part),
  );
  if (allFileReads) {
    return (
      <TraceIcon>
        <FilesIcon />
      </TraceIcon>
    );
  }
  const allLists = steps.every(
    (step) => step.part.tool === "glob" || step.part.tool === "list" || isDirectoryRead(step.part),
  );
  if (allLists) {
    return (
      <TraceIcon>
        <FolderIcon />
      </TraceIcon>
    );
  }
  return (
    <TraceIcon>
      <SearchIcon />
    </TraceIcon>
  );
}

/** Uses recorded runtime timestamps so reconnecting does not restart the elapsed time. */
function ActivityDuration({ start, end }: { start: number | undefined; end?: number | undefined }) {
  const now = useActivityClock(start !== undefined && end === undefined);
  if (start === undefined) return null;
  return <TraceDescription>{formatDuration(Math.max(0, (end ?? now) - start))}</TraceDescription>;
}
