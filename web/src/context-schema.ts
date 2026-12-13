import { z } from "zod";

export const referenceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("file"),
    label: z.string(),
    repository: z.string(),
    path: z.string(),
  }),
  z.object({ kind: z.literal("chat"), label: z.string(), chatID: z.string() }),
  z.object({
    kind: z.literal("pr"),
    label: z.string(),
    repository: z.string(),
    number: z.number().int().positive(),
    status: z.enum(["open", "draft", "closed", "merged", "unknown"]).optional(),
  }),
]);
export type ContextReference = z.infer<typeof referenceSchema>;
export function referenceKey(ref: ContextReference) {
  if (ref.kind === "file") return `file:${ref.repository}:${ref.path}`;
  if (ref.kind === "chat") return `chat:${ref.chatID}`;
  return `pr:${ref.repository}:${ref.number}`;
}
export function referenceLocation(ref: ContextReference) {
  if (ref.kind === "file") return `${ref.repository}/${ref.path}`;
  if (ref.kind === "chat") return ref.chatID;
  return `${ref.repository}#${ref.number}`;
}

const offsets = z.array(z.number().int().nonnegative()).optional();
export const messageReferenceSchema = referenceSchema.and(
  z.object({
    offsets,
  }),
);
export type MessageReference = z.infer<typeof messageReferenceSchema>;

export function mentionText(reference: ContextReference) {
  return `@${referenceLocation(reference)}`;
}

/** Only substitute exact matches at recorded positions. Identical paths typed
 * as ordinary text must stay editable and must not become references. */
export function splitMessage(text: string, references: MessageReference[]) {
  const parts: (string | { offset: number; reference: ContextReference })[] = [];
  const placed = new Set<ContextReference>();
  const mentions = references
    .flatMap((reference) => (reference.offsets ?? []).map((offset) => ({ offset, reference })))
    .toSorted((a, b) => a.offset - b.offset);
  let start = 0;
  for (const { offset, reference } of mentions) {
    if (offset < start) continue;
    const token = mentionText(reference);
    if (!text.startsWith(token, offset)) continue;
    if (offset > start) parts.push(text.slice(start, offset));
    parts.push({ offset, reference });
    placed.add(reference);
    start = offset + token.length;
  }
  if (start < text.length) parts.push(text.slice(start));
  return { parts, separate: references.filter((ref) => !placed.has(ref)) };
}
