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

export type Part =
  | { type: "text" | "reasoning"; text: string }
  | {
      type: "tool";
      id: string;
      name: string;
      time: { created: number; completed?: number };
      state: {
        status: string;
        input: unknown;
        metadata?: unknown;
        content?: readonly unknown[];
        error?: unknown;
        title?: string;
      };
    };
export type Message = {
  id: string;
  sessionID: string;
  time: { created: number; completed?: number };
} & (
  | { type: "user"; text: string }
  | {
      type: "assistant";
      parentID: string;
      model: { providerID: string; id: string };
      content: readonly Part[];
    }
);
export type Frame = {
  history: Message[];
  questions: {
    id: string;
    sessionID: string;
    questions: (Question.Prompt & { custom: boolean })[];
  }[];
};

function frame({ history, forms, sessionID }: Snapshot): Frame {
  const saved: Message[] = [];
  let parentID = "";
  for (const m of history) {
    if (m.type === "user") {
      parentID = m.id;
      saved.push({ ...m, sessionID });
    }
    if (m.type === "assistant") saved.push({ ...m, sessionID, parentID });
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
