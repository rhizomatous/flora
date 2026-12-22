import { z } from "zod";

import { executionSchema } from "./execution-schema";

export const eventNames = {
  "pr.opened": "PR opened",
  "pr.merged": "PR merged",
  "pr.closed": "PR closed",
  "pr.review": "PR review submitted",
  "pr.comment": "PR comment added",
  "issue.opened": "Issue opened",
  "issue.assigned": "Issue assigned",
  "issue.labeled": "Issue labeled",
  "issue.closed": "Issue closed",
  "check.completed": "GitHub Actions check completed on base branch",
} as const;
export function isEventKind(value: string): value is keyof typeof eventNames {
  return Object.hasOwn(eventNames, value);
}
const githubTriggerSchema = z.object({
  kind: z.custom<keyof typeof eventNames>((v) => typeof v === "string" && isEventKind(v)),
  repository: z.string(),
  actor: z.string().optional(),
  filter: z.string().optional(),
});
export type GitHubTrigger = z.infer<typeof githubTriggerSchema>;

export const automationRunSchema = z.object({
  id: z.string(),
  event: z.string().optional(),
  eventURL: z.string().optional(),
  automationID: z.string(),
  scheduledAt: z.string(),
  status: z.string(),
  reason: z.string(),
  chatID: z.string(),
  publicChatID: z.string().optional(),
  messageID: z.string(),
});

export const automationSchema = z.object({
  id: z.string(),
  projectID: z.string(),
  name: z.string(),
  instructions: z.string(),
  execution: executionSchema.nullable().optional(),
  description: z.string().max(2000).optional(),
  mode: z.enum(["new", "same", "origin"]),
  github: githubTriggerSchema.array().optional(),
  eventsOnly: z.boolean().optional(),
  dailyLimit: z.number().optional(),
  checked: z.string().optional(),
  scanError: z.string().optional(),
  frequency: z.enum(["daily", "weekdays", "weekly"]),
  days: z.array(z.number()).nullable(),
  time: z.string(),
  timeZone: z.string(),
  enabled: z.boolean(),
  nextRun: z.string(),
  chatID: z.string(),
  publicChatID: z.string().optional(),
  revision: z.number(),
  latestRun: automationRunSchema.optional(),
});
export type Automation = z.infer<typeof automationSchema>;
export const automationDetailSchema = z.object({
  automation: automationSchema,
  runs: z.array(automationRunSchema),
});
export type AutomationDetail = z.infer<typeof automationDetailSchema>;
export const nextRunSchema = z.object({ nextRun: z.string() });
