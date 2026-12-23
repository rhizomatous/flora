import { z } from "zod";

import { automationRunSchema } from "./automation-schemas";
import { messageReferenceSchema } from "./context-schema";
import { executionSchema } from "./execution-schema";
import { pullSummarySchema } from "./pull-schemas";

export { executionSchema, type Execution } from "./execution-schema";

const reportedIdentitySchema = z.object({ provider: z.string(), model: z.string() });
const subagentSummarySchema = z.object({
  id: z.string(),
  number: z.number().int().positive(),
  title: z.string(),
  model: reportedIdentitySchema.optional(),
  durationMs: z.number().int().nonnegative().optional(),
});

const reportedModelSchema = z.object({
  latest: reportedIdentitySchema.nullable(),
  models: z.number().int().nonnegative(),
});

export const chatSchema = z.object({
  reportedModel: reportedModelSchema.optional(),
  Execution: executionSchema.optional(),
  ExecutionRevision: z.number().int().nonnegative().optional(),
  pulls: pullSummarySchema.optional(),
  subagents: z.array(subagentSummarySchema).optional(),
  ID: z.string(),
  PublicID: z.string().regex(/^[A-Z]+-[1-9]\d*$/u),
  ProjectID: z.string(),
  Title: z.string(),
  PinnedAt: z.string().optional(),
  FolderID: z.string().optional(),
  Archived: z.boolean().optional(),
  ActivityRevision: z.number().int().nonnegative().optional(),
  LastViewedRevision: z.number().int().nonnegative().optional(),
  OrganizationRevision: z.number().int().nonnegative().optional(),
  Status: z.enum(["working", "waiting", "failed", "idle", "stopped"]),
  StatusReason: z.string(),
  UpdatedAt: z.string(),
  ImageDigest: z.string(),
  HarnessVersion: z.string(),
  canRegenerateTitle: z.boolean().optional(),
  StartingCommits: z.record(z.string(), z.string()),
});
export type Chat = z.infer<typeof chatSchema>;
const completionSchema = z.object({
  Payload: z.object({ url: z.string().optional() }).optional(),
  ChatID: z.string(),
  Sequence: z.number().int().nonnegative(),
  Kind: z
    .enum([
      "turn.completed",
      "turn.failed",
      "notification.question",
      "notification.approval",
      "notification.ci.passed",
      "notification.ci.attention",
    ])
    .default("turn.completed"),
});
export type Completion = z.infer<typeof completionSchema>;
export const feedSchema = z.object({
  chats: z.array(chatSchema),
  completions: z.array(completionSchema),
  notifications: z.array(completionSchema).optional(),
  cursor: z.number().int().nonnegative(),
});

// Read display fields from arbitrary tool inputs, ignoring non-string values.
/* oxlint-disable promise/prefer-await-to-then, unicorn/prefer-top-level-await, unicorn/no-useless-undefined -- Zod catch supplies synchronous parse fallbacks, not Promise handlers. */
export const toolDisplayInputSchema = z
  .object({
    description: z.string().optional().catch(undefined),
    path: z.string().optional().catch(undefined),
    command: z.string().optional().catch(undefined),
    pattern: z.string().optional().catch(undefined),
    url: z.string().optional().catch(undefined),
  })
  .catch({});
/* oxlint-enable promise/prefer-await-to-then, unicorn/prefer-top-level-await, unicorn/no-useless-undefined */

const timeSchema = z.object({ start: z.number(), end: z.number().optional() });
// Runtime parts are extensible. Preserve extra fields for the raw-part display while parsing
// every field used by transcript rendering. Tool inputs and provider errors remain opaque.
export const partSchema = z.looseObject({
  id: z.string().optional(),
  type: z.string(),
  text: z.string().optional(),
  name: z.string().optional(),
  filename: z.string().optional(),
  mime: z.string().optional(),
  url: z.string().optional(),
  time: timeSchema.optional(),
  state: z
    .looseObject({
      time: timeSchema.optional(),
      status: z.string(),
      input: z.unknown().optional(),
      output: z.string().optional(),
      error: z.string().optional(),
      title: z.string().optional(),
    })
    .optional(),
});
export type Part = z.infer<typeof partSchema>;
// Tool output is a list of content blocks. Only text blocks contribute to
// the transcript preview. Preserve native IDs and the original metadata.
const blockSchema = z.looseObject({ text: z.string().optional() });
const runtimeStateSchema = z.looseObject({
  status: z.string(),
  content: z.array(blockSchema).optional(),
  error: z.object({ message: z.string() }).optional(),
});
const runtimePartSchema = z
  .looseObject({
    type: z.string(),
    time: z.object({ created: z.number(), completed: z.number().optional() }).optional(),
    state: runtimeStateSchema.optional(),
  })
  .transform(({ time, state, ...part }): unknown => {
    const duration = time && { start: time.created, end: time.completed };
    return {
      ...part,
      time: duration,
      state: state && {
        ...state,
        status: state.status === "streaming" ? "pending" : state.status,
        time: duration,
        output: state.content?.map((block) => block.text ?? "").join(""),
        error: state.error?.message,
      },
    };
  })
  .pipe(partSchema);
const payloadSchema = z
  .object({
    command: z.object({ name: z.string(), arguments: z.string() }).optional(),
    references: z.array(messageReferenceSchema).optional(),
    type: z.string().optional(),
    status: z.string().optional(),
    error: z.unknown().optional(),
    content: z.array(runtimePartSchema).optional(),
    parts: z.array(partSchema).default([]),
  })
  .transform(({ content, parts, ...payload }) => ({ ...payload, parts: content ?? parts }));
export const messageSchema = z.object({
  RequestID: z.string().optional(),
  ID: z.string(),
  Role: z.string(),
  Text: z.string(),
  Provider: z.string(),
  Model: z.string(),
  Payload: payloadSchema,
});
export type Message = z.infer<typeof messageSchema>;
export const usageSchema = z.object({
  costUSD: z.number().nonnegative().nullable(),
  steps: z.number().int().nonnegative(),
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  reasoning: z.number().int().nonnegative(),
  cacheRead: z.number().int().nonnegative(),
  cacheWrite: z.number().int().nonnegative(),
  checkedAt: z.string(),
  collection: z
    .enum(["pending", "complete", "history_unavailable", "runtime_stopped"])
    .default("pending"),
});
export type Usage = z.infer<typeof usageSchema>;
export const contextUsageSchema = z.object({
  tokens: z.number().int().nonnegative().nullable(),
  limit: z.number().int().positive().nullable(),
  provider: z.string(),
  model: z.string(),
});
export type ContextUsage = z.infer<typeof contextUsageSchema>;
export const subagentSchema = z.object({
  id: z.string(),
  number: z.number().int().positive(),
  parentID: z.string(),
  title: z.string(),
  status: z.enum(["unknown", "working", "waiting", "idle", "failed", "stopped"]),
  collection: z.string(),
  created: z.number(),
  updatedAt: z.string(),
});
export type Subagent = z.infer<typeof subagentSchema>;
export const subagentDetailSchema = z.object({ messages: z.array(messageSchema) });
const preparationStepSchema = z.object({ label: z.string(), output: z.string().optional() });
const preparationSchema = z.object({
  attempt: z.string(),
  messageID: z.string(),
  started: z.number(),
  ended: z.number(),
  outcome: z.enum(["running", "failed", "ready", "stopped"]),
  steps: z.array(preparationStepSchema),
  canDefault: z.boolean(),
});
export type Preparation = z.infer<typeof preparationSchema>;
export const retrySchema = z.object({ accepted: z.literal(true) });
const chatAutomationRunSchema = automationRunSchema.extend({ automationName: z.string() });
export type ChatAutomationRun = z.infer<typeof chatAutomationRunSchema>;
export const detailSchema = z.object({
  preparation: preparationSchema.nullish(),
  automationRuns: z.array(chatAutomationRunSchema).default([]),
  usage: usageSchema.optional(),
  contextUsage: contextUsageSchema.optional(),
  chat: chatSchema,
  messages: z.array(messageSchema),
  subagents: z.array(subagentSchema).default([]),
  continuationBlockedReason: z.string().default(""),
});
export type Detail = z.infer<typeof detailSchema>;
export const acceptanceSchema = z.object({ Message: messageSchema, Duplicate: z.boolean() });
const statusPayload = z.object({ status: z.string(), reason: z.string(), message_id: z.string() });
export const activitySchema = z
  .object({
    ChatID: z.string(),
    Sequence: z.number().int().nonnegative(),
    Kind: z.string(),
    Payload: z.unknown().optional(),
  })
  .transform(({ Payload, ...event }) => {
    // Other activity payloads can include entire tool outputs. Only retain status details.
    const status = event.Kind === "status" ? statusPayload.safeParse(Payload).data : undefined;
    return { ...event, ...(status && { Payload: status }) };
  });
export type Activity = z.infer<typeof activitySchema>;
export const requestIdentitySchema = z.object({ body: z.string(), id: z.string() });

const optionSchema = z.object({ label: z.string(), description: z.string() });
const questionItemSchema = z.object({
  question: z.string(),
  header: z.string(),
  multiple: z.boolean().default(false),
  custom: z.boolean().default(true),
  options: z.array(optionSchema),
});
export const questionSchema = z.object({ id: z.string(), questions: z.array(questionItemSchema) });
export type Question = z.infer<typeof questionSchema>;
export const answeredSchema = z.object({ answered: z.literal(true) });
