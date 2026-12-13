import { closeHistory, history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { Schema, type Node } from "prosemirror-model";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { z } from "zod";

import { composerFormatting } from "./composer-formatting";
import {
  referenceSchema,
  mentionText,
  messageReferenceSchema,
  referenceKey,
  splitMessage,
  type ContextReference,
  type MessageReference,
} from "./context-schema";

export function nodeReference(node: Node) {
  return referenceSchema.parse(node.attrs.reference);
}

// A flat document keeps newlines and pasted code as plain text. Each selected
// reference occupies one editor position regardless of its displayed length.
export const schema = new Schema({
  nodes: {
    doc: { content: "inline*", code: true },
    text: { group: "inline" },
    reference: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { reference: {} },
      leafText: (node) => mentionText(nodeReference(node)),
      toDOM: (node) => ["span", mentionText(nodeReference(node))],
    },
  },
});

export function draftDocument(text: string, references: MessageReference[]) {
  const { parts, separate } = splitMessage(text, references);
  const nodes = parts.map((part) =>
    typeof part === "string"
      ? schema.text(part)
      : schema.node("reference", { reference: part.reference }),
  );
  // Older drafts saved references separately without positions.
  for (const reference of separate) {
    if (nodes.length > 0) nodes.push(schema.text(" "));
    nodes.push(schema.node("reference", { reference }));
  }
  return schema.node("doc", null, nodes);
}

export function serializeDraft(doc: Node) {
  let text = "";
  const references = new Map<string, ContextReference & { offsets: number[] }>();
  for (const node of doc.content.content) {
    if (node.isText) {
      text += node.text;
      continue;
    }
    const reference = nodeReference(node);
    const key = referenceKey(reference);
    const entry = references.get(key) ?? { ...reference, offsets: [] };
    entry.offsets.push(text.length);
    references.set(key, entry);
    text += mentionText(reference);
  }
  return { text, references: [...references.values()] };
}

const draftKey = (scope: string) => `flora-draft:${scope.replace(/^chat:/u, "")}`;

export function loadDraft(scope: string) {
  let text = "";
  try {
    text = sessionStorage.getItem(draftKey(scope)) ?? "";
    const references = z
      .array(messageReferenceSchema)
      .parse(JSON.parse(sessionStorage.getItem(`flora-context:${scope}`) ?? "[]"));
    return draftDocument(text, references);
  } catch {
    return draftDocument(text, []);
  }
}

export function saveDraft(scope: string, draft: ReturnType<typeof serializeDraft>) {
  try {
    sessionStorage.setItem(draftKey(scope), draft.text);
    sessionStorage.setItem(`flora-context:${scope}`, JSON.stringify(draft.references));
  } catch {
    // Storage may be disabled.
  }
}

export function editorState(doc: Node) {
  return EditorState.create({
    doc,
    selection: TextSelection.atEnd(doc),
    plugins: [
      composerFormatting,
      history(),
      keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo }),
    ],
  });
}

export function insertReference(
  view: EditorView,
  reference: ContextReference,
  range: { start: number; end: number } | null,
) {
  const { state } = view;
  const start = range?.start ?? state.selection.from;
  const end = range?.end ?? state.selection.to;
  const nodes = [schema.node("reference", { reference })];
  if (
    range === null &&
    start > 0 &&
    !/\s$/u.test(state.doc.textBetween(start - 1, start, "", "\uFFFC"))
  ) {
    nodes.unshift(schema.text(" "));
  }
  const tr = closeHistory(state.tr).replaceWith(start, end, nodes);
  tr.setSelection(TextSelection.create(tr.doc, start + nodes.length));
  view.dispatch(tr.scrollIntoView());
  // Undoing adjacent typing or deletion must preserve the accepted mention.
  view.dispatch(closeHistory(view.state.tr));
}

export function referenceKeydown(view: EditorView, event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const { selection, tr } = view.state;
  const { key } = event;
  const deleting = key === "Backspace" || key === "Delete";
  if (selection instanceof NodeSelection && deleting) {
    view.dispatch(tr.deleteSelection().scrollIntoView());
    return true;
  }
  if (!selection.empty || !(deleting || key === "ArrowLeft" || key === "ArrowRight")) return false;
  const left = key === "Backspace" || key === "ArrowLeft";
  const { $from, from } = selection;
  const adjacent = left ? $from.nodeBefore : $from.nodeAfter;
  if (adjacent?.type !== schema.nodes.reference) return false;
  const next = deleting
    ? NodeSelection.create(tr.doc, left ? from - 1 : from)
    : TextSelection.create(tr.doc, left ? from - 1 : from + 1);
  view.dispatch(tr.setSelection(next).scrollIntoView());
  return true;
}
