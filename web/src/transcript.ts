import type { Activity, Chat, Part, Message } from "./chat-schemas.ts";
import { readTodos, type Todo } from "./todos.ts";
import { isInternalPlumbingPart } from "./work-steps.ts";

export type WorkTiming = { start: number; end?: number | undefined };
export type WorkStep = { id: string; part: Part; todo?: { items: Todo[]; latest: boolean } };
export type TranscriptRow =
  | { kind: "message"; id: string; message: Message }
  | { kind: "compaction"; id: string; status: "running" | "completed" | "unknown"; summary: string }
  | {
      kind: "work";
      id: string;
      steps: WorkStep[];
      active: boolean;
      failed: boolean;
      timing?: WorkTiming | undefined;
    };

function interruptionLabel(status: string, reason: string) {
  if (status === "idle" && reason.startsWith("Current work interrupted")) return "Work interrupted";
  if (status === "stopped") {
    if (reason.startsWith("Continuous activity limit")) {
      return "Machine stopped at the activity limit";
    }
    if (reason.startsWith("Machine stopped")) return "Machine stopped";
  }
  if (status === "failed") {
    if (
      reason.startsWith("Docker reports that the machine was killed after running out of memory")
    ) {
      return "The machine ran out of memory.";
    }
    if (
      reason.startsWith("The machine exited") ||
      reason.includes("Execution ended unexpectedly")
    ) {
      return "The machine stopped unexpectedly.";
    }
  }
  return "";
}

// Status events arrive in sequence. A stop between turns has no active message ID,
// so it belongs after the last visible row of the preceding turn.
export function interruptionHistory(
  chat: Pick<Chat, "ID" | "Status" | "StatusReason">,
  rows: TranscriptRow[],
  activity: Activity[],
) {
  const ends = new Map<string, string>();
  let turn = "";
  for (const row of rows) {
    if (row.kind === "message" && row.message.Role === "user") turn = row.id;
    if (turn) ends.set(turn, row.id);
  }

  const history = new Map<string, { sequence: number; label: string }[]>();
  const statuses = activity.filter((event) => event.ChatID === chat.ID && event.Kind === "status");
  turn = "";
  for (const event of statuses) {
    const payload = event.Payload;
    if (!payload) continue;
    turn = payload.message_id || turn;
    // The current status already appears below the transcript with its full reason.
    if (
      event === statuses.at(-1) &&
      payload.status === chat.Status &&
      payload.reason === chat.StatusReason
    ) {
      continue;
    }
    const row = ends.get(turn);
    const label = interruptionLabel(payload.status, payload.reason);
    if (row === undefined || !label) continue;
    history.set(row, [...(history.get(row) ?? []), { sequence: event.Sequence, label }]);
  }
  return history;
}

/** Runtime bookkeeping stays in the saved payload but does not appear in the conversation. */
export function isVisiblePart(part: Part) {
  return !["step-start", "step-finish", "patch", "snapshot"].includes(part.type);
}

export function isLivePart(part: Part) {
  return (
    part.state?.status === "running" ||
    part.state?.status === "pending" ||
    (part.type === "reasoning" && part.time?.end === undefined)
  );
}

export function isFailedPart(part: Part) {
  return part.state?.status === "error" || (part.state?.error ?? "") !== "";
}

function isEmptyReasoning(part: Part) {
  return part.type === "reasoning" && (part.text ?? "").trim() === "";
}

function expandTimingWithHidden(
  base: WorkTiming | undefined,
  hiddenParts: Part[],
  active: boolean,
): WorkTiming | undefined {
  if (base === undefined) return undefined;
  let { start, end } = base;
  for (const part of hiddenParts) {
    const time = part.state?.time ?? part.time;
    if (time === undefined || !Number.isFinite(time.start)) continue;
    if (time.end !== undefined && (!Number.isFinite(time.end) || time.end < time.start)) continue;
    start = Math.min(start, time.start);
    if (!active && time.end !== undefined && end !== undefined) {
      end = Math.max(end, time.end);
    }
  }
  return { start, end };
}

/**
 * Groups saved work across runtime messages. Prose, user messages, checkpoints, and errors end a group.
 * Empty completed reasoning, superseded todo snapshots, and internal container metadata reads are omitted from
 * visible steps while still contributing their timestamps to group duration and preserving group identity.
 */
export function buildTranscript(messages: Message[], chatStatus: string): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  const hiddenByWork = new Map<string, Part[]>();
  const liveStatus = chatStatus === "working" || chatStatus === "waiting";
  let work: Extract<TranscriptRow, { kind: "work" }> | undefined;
  let turnStart = 0;
  let latestTodo: WorkStep["todo"];
  for (const message of messages) {
    if (message.Role === "user") {
      work = undefined;
      rows.push({ kind: "message", id: message.ID, message });
      turnStart = rows.length;
      continue;
    }
    const { info } = message.Payload;
    if (info?.summary === true && (info.error === undefined || info.error === null)) {
      const status = info.compactionStatus;
      // A stopped turn can leave a running snapshot behind, even after a new turn starts.
      if (status === "running" && (!liveStatus || message !== messages.at(-1))) continue;
      if (status === "failed") continue;
      const summary = message.Text.trim();
      if (status !== "running" && status !== "completed" && summary === "") continue;
      work = undefined;
      rows.push({
        kind: "compaction",
        id: message.ID,
        status: status === "running" || status === "completed" ? status : "unknown",
        summary,
      });
      continue;
    }
    let prose: Extract<TranscriptRow, { kind: "message" }> | undefined;
    const savedParts = message.Payload.parts;
    const parts = savedParts.length > 0 ? savedParts : [{ type: "text", text: message.Text }];
    for (const [index, part] of parts.entries()) {
      if (!isVisiblePart(part)) continue;
      const id = `${message.ID}:${part.id ?? index}`;
      if (part.type === "text") {
        if ((part.text ?? "").trim() === "") continue;
        work = undefined;
        if (prose) {
          prose.message.Payload.parts.push(part);
        } else {
          prose = {
            kind: "message",
            id: `text:${id}`,
            message: { ...message, Text: "", Payload: { parts: [part] } },
          };
          rows.push(prose);
        }
      } else {
        prose = undefined;
        if (!work) {
          work = { kind: "work", id: `work:${id}`, steps: [], active: false, failed: false };
          rows.push(work);
          hiddenByWork.set(work.id, []);
        }
        const hidden = hiddenByWork.get(work.id);
        if (isEmptyReasoning(part) && !(liveStatus && isLivePart(part))) {
          hidden?.push(part);
          continue;
        }
        if (isInternalPlumbingPart(part)) {
          hidden?.push(part);
          continue;
        }
        const step: WorkStep = { id, part };
        const todos = readTodos(part);
        if (todos !== undefined) {
          latestTodo = { items: todos, latest: false };
          step.todo = latestTodo;
        }
        work.steps.push(step);
      }
    }
    if (message.Payload.info?.error !== undefined && message.Payload.info.error !== null) {
      work = undefined;
      rows.push({
        kind: "message",
        id: `error:${message.ID}`,
        message: { ...message, Text: "", Payload: { parts: [], info: message.Payload.info } },
      });
    }
  }
  if (latestTodo) latestTodo.latest = true;
  for (const row of rows) {
    if (row.kind !== "work") continue;
    const hidden = hiddenByWork.get(row.id);
    const kept: WorkStep[] = [];
    for (const step of row.steps) {
      if (step.todo !== undefined && !step.todo.latest) {
        hidden?.push(step.part);
      } else {
        kept.push(step);
      }
    }
    row.steps = kept;
  }
  const visibleRows: TranscriptRow[] = [];
  let visibleTurnStart = 0;
  for (const [index, row] of rows.entries()) {
    if (index === turnStart) visibleTurnStart = visibleRows.length;
    if (row.kind === "work" && row.steps.length === 0) continue;
    visibleRows.push(row);
  }
  if (turnStart === rows.length) visibleTurnStart = visibleRows.length;
  const last = visibleRows.at(-1);
  if (liveStatus) {
    for (const row of visibleRows.slice(visibleTurnStart)) {
      if (row.kind === "work") {
        row.active = row === last || row.steps.some((step) => isLivePart(step.part));
      }
    }
  }
  // A failed tool alone does not prove that the turn failed or that another tool recovered it.
  if (chatStatus === "failed") {
    const lastWork = visibleRows.slice(visibleTurnStart).findLast((row) => row.kind === "work");
    if (lastWork?.kind === "work") {
      lastWork.failed = lastWork.steps.some((step) => isFailedPart(step.part));
    }
  }
  for (const row of visibleRows) {
    if (row.kind !== "work") continue;
    row.timing = expandTimingWithHidden(
      workTiming(row.steps, row.active),
      hiddenByWork.get(row.id) ?? [],
      row.active,
    );
  }
  return visibleRows;
}

/** Returns wall-clock bounds only when every step has usable timing; missing data never becomes a zero-second duration. */
export function workTiming(steps: WorkStep[], active: boolean): WorkTiming | undefined {
  const times = steps.map(({ part }) => part.state?.time ?? part.time);
  if (
    times.length === 0 ||
    times.some((time) => time === undefined || !Number.isFinite(time.start))
  ) {
    return;
  }
  const starts: number[] = [];
  const ends: number[] = [];
  for (const time of times) {
    if (!time) return;
    starts.push(time.start);
    if (time.end === undefined) {
      if (!active) return;
    } else {
      if (!Number.isFinite(time.end) || time.end < time.start) return;
      ends.push(time.end);
    }
  }
  return { start: Math.min(...starts), end: active ? undefined : Math.max(...ends) };
}

export function formatDuration(milliseconds: number) {
  if (milliseconds < 1000) return "less than 1s";
  const seconds = Math.floor(milliseconds / 1000);
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
}
