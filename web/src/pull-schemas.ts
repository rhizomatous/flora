import { z } from "zod";

const pullCheckSchema = z.object({
  key: z.string().optional(),
  name: z.string(),
  state: z.string(),
  url: z.string().optional(),
});
const pullChecksSchema = z.object({
  sha: z.string().optional(),
  items: z
    .array(pullCheckSchema)
    .nullable()
    .transform((items) => items ?? []),
  checkedAt: z.string().optional(),
  attemptedAt: z.string().optional(),
  error: z.string().optional(),
});

const reviewerSchema = z.object({ name: z.string(), avatar: z.string().optional() });
const issueSchema = z.object({ number: z.number(), title: z.string(), url: z.string() });
const issuesSchema = z.object({
  items: z
    .array(issueSchema)
    .nullable()
    .transform((items) => items ?? []),
  checkedAt: z.string().optional(),
  error: z.string().optional(),
});
export const pullSchema = z.object({
  headRepository: z.string().optional(),
  watch: z
    .object({
      revision: z.string(),
      state: z.enum(["watching", "repairing", "passed", "attention", "stopped"]),
      attempts: z.number().int(),
      reason: z.string().optional(),
    })
    .optional(),
  authorAvatar: z.string().optional(),
  createdAt: z.string().optional(),
  reviewers: z.array(reviewerSchema).nullable().optional(),
  labels: z.array(z.string()).nullable().optional(),
  metadataKnown: z.boolean().optional(),
  issues: issuesSchema.optional(),
  body: z.string().optional(),
  author: z.string().optional(),
  headRef: z.string().optional(),
  baseRef: z.string().optional(),
  headSHA: z.string().optional(),
  headCheckedAt: z.string().optional(),
  checks: pullChecksSchema.optional(),
  title: z.string().optional(),
  additions: z.number().optional(),
  deletions: z.number().optional(),
  repository: z.string().optional(),
  url: z.string(),
  number: z.number(),
  // Unverified saved PRs can have an empty or unfamiliar state; the UI shows Unknown.
  state: z.string(),
  draft: z.boolean(),
});
export type Pull = z.infer<typeof pullSchema>;
// Go encodes an uninitialized pull list as null. Consumers always receive an array.
export const pullSummarySchema = z.object({
  items: z
    .array(pullSchema)
    .nullable()
    .transform((items) => items ?? []),
  error: z.string(),
  errorKind: z.enum(["load", "refresh"]).optional(),
  checkedAt: z.string(),
});
export type PullSummary = z.infer<typeof pullSummarySchema>;
