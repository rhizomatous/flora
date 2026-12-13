import { expect, test } from "vitest";

import { fileLabel } from "./file-label";

const file = { repository: "flora/web", path: "src/old/lib/index.ts" };

test("only distinct files with the same name need a longer label", () => {
  const peers = [file, { ...file }, { ...file, path: "src/myindex.ts" }];
  expect(fileLabel(file, peers)).toBe("index.ts");
});

test("labels stop at the first distinguishing folder, repository or owner", () => {
  const peers = [
    file,
    { ...file, path: "src/new/lib/index.ts" },
    { ...file, path: "index.ts" },
    { ...file, path: "index.ts", repository: "flora/api" },
    { ...file, path: "index.ts", repository: "other/api" },
  ];
  expect(peers.map((peer) => fileLabel(peer, peers))).toEqual([
    "old/lib/index.ts",
    "new/lib/index.ts",
    "web/index.ts",
    "flora/api/index.ts",
    "other/api/index.ts",
  ]);
});

test("a full location can also be a suffix of another file path", () => {
  const root = { repository: "flora/web", path: "index.ts" };
  const nested = { ...root, path: "flora/web/index.ts" };
  expect(fileLabel(root, [root, nested])).toBe("flora/web/index.ts");
  expect(fileLabel(nested, [root, nested])).toBe("web/flora/web/index.ts");
});
