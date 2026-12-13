import { expect, test } from "vitest";

import { draftDocument, serializeDraft } from "./composer-document";
import { splitMessage, type ContextReference } from "./context-schema";

const file: ContextReference = {
  kind: "file",
  label: "index.ts",
  path: "two words/index.ts",
  repository: "owner/web",
};

test("repeated mentions share one source and leave identical literal text alone", () => {
  const token = "@owner/web/two words/index.ts";
  const text = `🌿 ${token} and ${token}\nLiteral: ${token}`;
  const offsets = [text.indexOf(token), text.indexOf(token, text.indexOf(token) + 1)];
  const references = [{ ...file, offsets }];
  const doc = draftDocument(text, references);
  expect(doc.childCount).toBe(5);
  expect(doc.lastChild?.text).toBe(`\nLiteral: ${token}`);
  expect(serializeDraft(doc)).toEqual({ text, references });
  expect(doc.textContent).toBe(text);
});

test("a reference with no matching position cannot replace message text", () => {
  const misplaced = { ...file, offsets: [0] };
  expect(splitMessage("Keep the original", [misplaced])).toEqual({
    parts: ["Keep the original"],
    separate: [misplaced],
  });
});

test("legacy drafts restore detached sources after the original text", () => {
  const draft = serializeDraft(draftDocument("Review", [file]));
  expect(draft.text).toBe("Review @owner/web/two words/index.ts");
  expect(draft.references).toEqual([{ ...file, offsets: [7] }]);
});
