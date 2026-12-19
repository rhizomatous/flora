import assert from "node:assert/strict";

import { test } from "vitest";

import type { Message, Part } from "./chat-schemas.ts";
import { buildTranscript, interruptionHistory, workTiming, formatDuration } from "./transcript.ts";

function message(id: string, parts: Part[], role = "assistant"): Message {
  return { ID: id, Role: role, Text: "", Provider: "", Model: "", Payload: { parts } };
}
function tool(id: string, [start, end]: [number, number], status = "completed"): Part {
  return { id, type: "tool", tool: "bash", state: { status, time: { start, end } } };
}
const user = message("user", [{ type: "text", text: "Please fix it" }], "user");

test("compaction separates work groups without becoming a reply or a step", () => {
  const checkpoint = message("checkpoint", [{ type: "text", text: "" }]);
  checkpoint.Payload.info = { summary: true, compactionStatus: "running" };
  const before = message("before", [tool("read", [1, 2])]);
  const messages = [user, before, checkpoint];
  assert.deepEqual(buildTranscript(messages, "working").at(-1), {
    kind: "compaction",
    id: "checkpoint",
    status: "running",
    summary: "",
  });
  for (const status of ["idle", "failed", "stopped"]) {
    assert.equal(buildTranscript(messages, status).length, 2);
  }
  assert.equal(buildTranscript([...messages, user], "working").length, 3);

  checkpoint.Payload.info.compactionStatus = "completed";
  checkpoint.Text = "Earlier work";
  checkpoint.Payload.parts = [{ type: "text", text: checkpoint.Text }, { type: "step-finish" }];
  const after = message("after", [tool("check", [3, 4])]);
  const rows = buildTranscript([...messages, after], "working");
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["message", "work", "compaction", "work"],
  );
  assert.deepEqual(rows[2], {
    kind: "compaction",
    id: "checkpoint",
    status: "completed",
    summary: "Earlier work",
  });
  assert.deepEqual(
    rows.filter((row) => row.kind === "work").map((row) => row.active),
    [false, true],
  );
});

test("saved summaries without status never imply success or running work", () => {
  const checkpoint = message("checkpoint", []);
  checkpoint.Payload.info = { summary: true };
  assert.deepEqual(buildTranscript([checkpoint], "working"), []);
  checkpoint.Text = "Keep this";
  assert.deepEqual(buildTranscript([checkpoint], "idle"), [
    { kind: "compaction", id: "checkpoint", status: "unknown", summary: "Keep this" },
  ]);
});

test("compaction errors keep the usual message error display", () => {
  const checkpoint = message("checkpoint", [{ type: "text", text: "" }]);
  checkpoint.Payload.info = {
    summary: true,
    compactionStatus: "failed",
    error: { name: "compaction.failed" },
  };
  const rows = buildTranscript([checkpoint], "failed");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.id, "error:checkpoint");
});

test("only the latest saved todo list stays visible across work groups and user turns", () => {
  const first: Part = {
    id: "todos",
    type: "tool",
    tool: "todowrite",
    state: {
      status: "completed",
      input: { todos: [{ content: "Inspect", status: "pending" }] },
    },
  };
  const cleared: Part = { ...first, state: { status: "completed", input: { todos: [] } } };
  const failed: Part = { ...first, state: { ...first.state, status: "error", error: "Not saved" } };
  const messages = [
    user,
    message("a", [first]),
    message("update", [{ type: "text", text: "The plan changed." }]),
    message("next-user", [{ type: "text", text: "Drop the plan" }], "user"),
    message("b", [cleared, { ...failed, id: "failed" }]),
  ];
  const before = structuredClone(messages);
  const rows = buildTranscript(messages, "idle");
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["message", "message", "message", "work"],
  );
  const steps = rows.flatMap((row) => (row.kind === "work" ? row.steps : []));
  assert.deepEqual(
    steps.map((step) => step.todo?.latest),
    [true, undefined],
  );
  assert.deepEqual(steps[0]?.todo?.items, []);
  assert.deepEqual(messages, before);
});

test("empty reasoning and internal container reads are hidden while preserving duration and group identity", () => {
  const liveStart = message("a", [{ id: "r0", type: "reasoning", text: "", time: { start: 0 } }]);
  const liveRows = buildTranscript([user, liveStart], "working");
  assert.ok(liveRows[1]?.kind === "work");
  assert.equal(liveRows[1].steps.length, 1);

  const finishedRows = buildTranscript(
    [
      user,
      message("a", [
        { id: "r0", type: "reasoning", text: "", time: { start: 0, end: 4000 } },
        {
          id: "meta",
          type: "tool",
          tool: "read",
          state: {
            status: "completed",
            title: "../home/flora/.flora-repositories.json",
            input: { filePath: "/home/flora/.flora-repositories.json" },
            time: { start: 4000, end: 4200 },
          },
        },
        { id: "r1", type: "reasoning", text: "  \n ", time: { start: 4200, end: 5000 } },
        tool("check", [5000, 7000]),
      ]),
    ],
    "idle",
  );
  const finishedWork = finishedRows[1];
  assert.ok(finishedWork?.kind === "work");
  assert.equal(finishedWork.id, liveRows[1].id);
  assert.deepEqual(
    finishedWork.steps.map((step) => step.id),
    ["a:check"],
  );
  assert.deepEqual(finishedWork.timing, { start: 0, end: 7000 });

  const onlyEmpty = buildTranscript(
    [
      user,
      message("a", [{ id: "r0", type: "reasoning", text: "", time: { start: 0, end: 2000 } }]),
      message("b", [{ type: "text", text: "Hello!" }]),
    ],
    "idle",
  );
  assert.deepEqual(
    onlyEmpty.map((row) => row.kind),
    ["message", "message"],
  );
});

test("work spans runtime messages and ignores empty text and runtime bookkeeping", () => {
  const rows = buildTranscript(
    [
      user,
      message("snapshot", [{ type: "snapshot", snapshot: "before" }]),
      message("a", [tool("read", [0, 500], "error")]),
      message("b", [
        { type: "step-start" },
        { type: "text", text: "  " },
        tool("check", [500, 2500]),
        { type: "patch", hash: "after", files: ["/workspace/config.ts"] },
        { type: "step-finish" },
      ]),
      message("c", [{ type: "text", text: "Finished." }]),
      message("patch", [{ type: "patch", hash: "final", files: ["/workspace/config.ts"] }]),
    ],
    "idle",
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["message", "work", "message"],
  );
  const group = rows[1];
  assert.ok(group?.kind === "work");
  assert.equal(group.steps.length, 2);
  assert.equal(group.failed, false);
  assert.deepEqual(workTiming(group.steps, false), { start: 0, end: 2500 });
});

test("visible updates and user replies split groups, including within a single runtime message", () => {
  const rows = buildTranscript(
    [
      user,
      message("a", [
        tool("one", [0, 1000]),
        { type: "text", text: "Checking another file." },
        tool("two", [1000, 2000]),
      ]),
      message("user2", [{ type: "text", text: "Try again" }], "user"),
      message("b", [tool("three", [2000, 3000])]),
    ],
    "working",
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["message", "work", "message", "work", "message", "work"],
  );
  assert.deepEqual(
    rows.filter((row) => row.kind === "work").map((row) => row.active),
    [false, false, true],
  );
});

test("group identity survives appended steps and completion so disclosure state can survive streaming", () => {
  const first = message("a", [
    { id: "one", type: "tool", state: { status: "running", time: { start: 0 } } },
  ]);
  const before = buildTranscript([user, first], "working");
  const after = buildTranscript(
    [
      user,
      message("a", [tool("one", [0, 1000])]),
      message("b", [tool("two", [500, 2000])]),
      message("c", [{ type: "text", text: "Done" }]),
    ],
    "idle",
  );
  assert.equal(before[1]?.id, after[1]?.id);
  assert.equal(before[1]?.kind === "work" && before[1].active, true);
  assert.equal(after[1]?.kind === "work" && after[1].active, false);
});

test("failures are emphasized only when the current turn has an explicit failed status", () => {
  const messages = [
    user,
    message("a", [tool("one", [0, 1000], "error")]),
    message("user2", [{ type: "text", text: "Retry" }], "user"),
    message("b", [tool("two", [1000, 2000], "error")]),
  ];
  for (const status of ["working", "idle", "stopped"]) {
    assert.equal(
      buildTranscript(messages, status).some((row) => row.kind === "work" && row.failed),
      false,
    );
  }
  assert.deepEqual(
    buildTranscript(messages, "failed")
      .filter((row) => row.kind === "work")
      .map((row) => row.failed),
    [false, true],
  );
});

test("message-level errors stay visible and preserve their order", () => {
  const failed = message("a", [tool("one", [0, 1000])]);
  failed.Payload.info = { error: { message: "Provider disconnected" } };
  const rows = buildTranscript([user, failed, message("b", [tool("two", [1000, 2000])])], "failed");
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["message", "work", "message", "work"],
  );
  assert.ok(rows[2]?.kind === "message");
  assert.deepEqual(rows[2].message.Payload.info?.error, { message: "Provider disconnected" });
});

test("timing uses elapsed wall time for parallel work and refuses incomplete or invalid timing", () => {
  const steps = [tool("a", [0, 3000]), tool("b", [1000, 4000])].map((part) => ({
    id: part.id ?? "",
    part,
  }));
  assert.deepEqual(workTiming(steps, false), { start: 0, end: 4000 });
  assert.deepEqual(workTiming(steps, true), { start: 0, end: undefined });
  assert.equal(workTiming([...steps, { id: "unknown", part: { type: "tool" } }], false), undefined);
  assert.equal(
    workTiming(
      [{ id: "running", part: { type: "tool", state: { status: "running", time: { start: 0 } } } }],
      false,
    ),
    undefined,
  );
  assert.equal(workTiming([{ id: "invalid", part: tool("bad", [2000, 1000]) }], false), undefined);
  assert.equal(formatDuration(10), "less than 1s");
  assert.equal(formatDuration(140_000), "2m 20s");
});

test("text-only saved messages, reasoning, unknown parts, and empty assistant messages remain safe", () => {
  const text = message("text", []);
  text.Text = "Saved response";
  const rows = buildTranscript(
    [
      user,
      message("empty", [{ type: "text", text: "" }]),
      text,
      message("work", [
        { id: "r", type: "reasoning", text: "Inspecting", time: { start: 1, end: 2 } },
        { id: "attachment", type: "file" },
      ]),
    ],
    "idle",
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["message", "message", "work"],
  );
  assert.ok(rows[1]?.kind === "message");
  assert.equal(rows[1].message.Payload.parts[0]?.text, "Saved response");
  assert.ok(rows[2]?.kind === "work");
  assert.equal(rows[2].steps.length, 2);
  assert.equal(workTiming(rows[2].steps, false), undefined);
});

test("a parallel action remains live across a visible update until its runtime status finishes", () => {
  const running = message("a", [
    { id: "job", type: "tool", state: { status: "running", time: { start: 1000 } } },
  ]);
  const update = message("b", [{ type: "text", text: "The checks are still running." }]);
  const rows = buildTranscript([user, running, update], "working");
  assert.ok(rows[1]?.kind === "work");
  assert.equal(rows[1].active, true);
  const stopped = buildTranscript([user, running, update], "stopped");
  assert.ok(stopped[1]?.kind === "work");
  assert.equal(stopped[1].active, false);
  assert.equal(workTiming(stopped[1].steps, false), undefined);
});

test("interruptions stay with the affected turn after waking and sending a follow-up", () => {
  const reply = message("reply", [{ type: "text", text: "First reply" }]);
  const next = message("next", [], "user");
  const rows = buildTranscript([user, reply, next], "failed");
  let sequence = 0;
  const status = (message_id: string, value: string, reason: string) => ({
    Sequence: ++sequence,
    ChatID: "chat",
    Kind: "status",
    Payload: { message_id, status: value, reason },
  });
  const reason = "The machine exited with code 1. Execution ended unexpectedly.";
  const chat = { ID: "chat", Status: "failed", StatusReason: reason } as const;
  const events = [
    status("user", "idle", "Turn completed"),
    status("", "failed", "Docker reports that the machine was killed after running out of memory"),
    status("", "idle", "Machine awake"),
    { ...status("user", "stopped", "Machine stopped"), ChatID: "other" },
    status("next", "failed", reason),
  ];
  const current = interruptionHistory(chat, rows, events);
  assert.ok(rows[1]?.kind === "message" && rows[1].message.ID === "reply");
  assert.deepEqual(current.get(rows[1].id), [
    { sequence: 2, label: "The machine ran out of memory." },
  ]);
  assert.equal(current.has("next"), false);
  const awake = interruptionHistory(
    { ...chat, Status: "idle", StatusReason: "Machine awake" },
    rows,
    [...events, status("", "idle", "Machine awake")],
  );
  assert.deepEqual(awake.get("next"), [
    { sequence: 5, label: "The machine stopped unexpectedly." },
  ]);
});
