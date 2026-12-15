import type { SessionMessage, Question } from "@opencode/sdk";

type Form = {
  id: string;
  sessionID: string;
  title: string;
  metadata: unknown;
  fields: {
    key: string;
    title: string;
    description: string;
    type: string;
    custom?: boolean;
    options: { value: string; label: string; description: string }[];
  }[];
};
type Snapshot = {
  sessionID: string;
  history: (typeof SessionMessage.Info.Encoded)[];
  forms: Form[];
};
export type Capture = { name: string; frames: Snapshot[] };

type Base = {
  id: string;
  sessionID: string;
  time: { created: number; completed?: number };
  agent: string;
};
export type Message = Base &
  (
    | { role: "user"; model?: { providerID: string; modelID: string } }
    | {
        role: "assistant";
        parentID: string;
        providerID: string;
        modelID: string;
        mode?: string;
        path?: unknown;
        cost?: number;
        tokens?: unknown;
      }
  );
type State = {
  input: unknown;
  metadata?: Record<string, unknown>;
  output?: string;
  error?: string;
  title?: string;
} & (
  | { status: "completed"; time: { start: number; end: number } }
  | { status: "running" | "error" | "pending"; time: { start: number; end?: number } }
);
export type Part = { id: string; messageID: string; sessionID: string } & (
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool"; tool: string; callID: string; state: State }
);
export type Frame = {
  history: { info: Message; parts: Part[] }[];
  questions: {
    id: string;
    sessionID: string;
    questions: (Question.Prompt & { custom: boolean })[];
  }[];
};

// Captures retain native wire data. The preview replays the saved chat format
// used by the browser, with stable part IDs across successive snapshots.
function frame({ history, forms, sessionID }: Snapshot): Frame {
  const saved: Frame["history"] = [];
  let parentID = "";
  for (const m of history) {
    if (m.type !== "user" && m.type !== "assistant") continue;
    const common = { id: m.id, time: { ...m.time }, sessionID };
    const part = { messageID: m.id, sessionID };
    if (m.type === "user") {
      parentID = m.id;
      saved.push({
        info: { ...common, role: "user", agent: "build" },
        parts: [{ ...part, id: `${m.id}_0`, type: "text", text: m.text }],
      });
      continue;
    }
    const info: Message = {
      ...common,
      role: "assistant",
      agent: m.agent,
      parentID,
      providerID: m.model.providerID,
      modelID: m.model.id,
    };
    const parts = m.content.map((p, i): Part => {
      const id = `${m.id}_${i}`;
      if (p.type !== "tool") return { ...part, id, type: p.type, text: p.text };
      const s = p.state;
      const base = { input: s.input, time: { start: p.time.created } };
      let state: State;
      if (s.status === "completed") {
        state = {
          ...base,
          status: "completed",
          time: { ...base.time, end: p.time.completed ?? p.time.created },
          output: s.content.map((b) => ("text" in b ? b.text : "")).join(""),
        };
      } else if (s.status === "error") {
        state = {
          ...base,
          status: "error",
          error: s.error.message,
          time: { ...base.time, end: p.time.completed ?? p.time.created },
        };
      } else {
        state = { ...base, status: s.status === "streaming" ? "pending" : "running" };
      }
      return {
        ...part,
        id,
        type: "tool",
        tool: p.name === "shell" ? "bash" : p.name,
        callID: p.id,
        state,
      };
    });
    saved.push({ info, parts });
  }
  return {
    history: saved,
    questions: forms.map((f) => ({
      id: f.id,
      sessionID,
      questions: f.fields.map((field) => ({
        header: field.title,
        question: field.description,
        multiple: field.type === "multiselect",
        custom: field.custom ?? false,
        options: field.options,
      })),
    })),
  };
}

export function project(captures: Capture[]) {
  return captures.map(({ name, frames }) => ({
    name,
    frames: frames.map((snapshot) => frame(snapshot)),
  }));
}
