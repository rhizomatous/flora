import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import { createServer } from "vite";
import { test } from "vitest";

import { detailSchema, subagentDetailSchema } from "../../web/src/chat-schemas.ts";
import { modelOptionSchema } from "../../web/src/model-options.ts";
import { captured } from "./captured.ts";
import { projects as fixtureProjects, stories, scenarios } from "./scenarios.ts";
import {
  chatPreview,
  chatAt,
  messages,
  previewFrameMs,
  rebaseFrame,
  type Frame,
} from "./server.ts";

test("captures match the pinned SDK and cover real OpenCode tool and question states", async () => {
  const image = await readFile(new URL("../../agent/image/Dockerfile", import.meta.url), "utf8");
  const manifest = await readFile(new URL("../../package.json", import.meta.url), "utf8");
  assert.match(image, /opencode:1\.2\.27@sha256:/);
  assert.match(manifest, /"@opencode-ai\/sdk": "1\.2\.27"/);
  const frames: Frame[] = captured.flatMap<Frame>((s) => s.frames);
  const tools = frames
    .flatMap((f) => f.history.flatMap((m) => m.parts))
    .filter((p) => p.type === "tool");
  for (const status of ["running", "completed", "error"]) {
    assert.ok(tools.some((p) => p.state.status === status));
  }
  assert.ok(frames.some((f) => f.questions.length > 0));
  for (const frame of frames) {
    for (const m of frame.history) {
      for (const part of m.parts) {
        assert.equal(part.messageID, m.info.id);
        assert.equal(part.sessionID, m.info.sessionID);
      }
    }
    const saved = messages(frame, "fixture");
    for (const [i, row] of saved.entries()) {
      assert.equal(row.RuntimeMessageID, frame.history[i]?.info.id);
      assert.deepEqual(row.Payload, row.Role === "user" ? {} : frame.history[i]);
      if (row.Role === "user") {
        assert.equal(row.Provider, "");
        assert.doesNotMatch(row.Text, /preview:(completed|waiting|recovery|long)/);
      }
    }
  }
});

test("preview serves isolated fixtures and replays saved events with resumable IDs", async () => {
  const server = await createServer({
    configFile: false,
    plugins: [chatPreview()],
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "silent",
  });
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address !== undefined && address !== null && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const controller = new AbortController();
  try {
    for (const id of [
      "working",
      "completed",
      "waiting",
      "recovery",
      "long",
      "checkout",
      "pagination",
      "focus",
      "subagents",
    ]) {
      const response = await fetch(`${base}/api/chats/${id}`);
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.match(text, /"messages":\[/);
      assert.doesNotMatch(text, /preview:(completed|waiting|recovery|long)/);
      assert.match(text, /"HarnessVersion":"1.2.27"/);
    }
    const subagentResponse = await fetch(`${base}/api/chats/subagents`);
    const subagentReview = detailSchema.parse(await subagentResponse.json());
    assert.equal(subagentReview.subagents.length, 2);
    assert.equal(subagentReview.chat.subagents?.length, 2);
    for (const summary of subagentReview.chat.subagents ?? []) {
      assert.deepEqual(summary.model, { provider: "anthropic", model: "claude-sonnet-4-6" });
      assert.equal(summary.durationMs, 3000);
    }
    for (const agent of subagentReview.subagents) {
      const childResponse = await fetch(`${base}/api/chats/subagents/subagents/${agent.id}`);
      assert.equal(childResponse.status, 200);
      const child = subagentDetailSchema.parse(await childResponse.json());
      assert.equal(child.messages[0]?.Role, "user");
      assert.ok(
        child.messages.some((message) =>
          message.Payload.parts.some((part) => part.type === "tool"),
        ),
      );
      assert.ok(
        (child.messages.at(-1)?.Text ?? "").includes(
          agent.number === 1 ? "separate identities" : "discoverable",
        ),
      );
      const unrelated = await fetch(`${base}/api/chats/completed/subagents/${agent.id}`);
      assert.equal(unrelated.status, 404);
    }
    const modelsResponse = await fetch(`${base}/api/models?chat=completed`);
    assert.equal(modelsResponse.status, 200);
    const models: unknown = await modelsResponse.json();
    assert.ok(
      typeof models === "object" &&
        models !== null &&
        "models" in models &&
        Array.isArray(models.models),
    );
    const model = modelOptionSchema.parse(models.models[0]);
    assert.equal(model.id, "claude-sonnet-4-6");
    assert.deepEqual(model.variants, ["low", "medium", "high", "max"]);
    const missingModels = await fetch(`${base}/api/models?chat=missing`);
    assert.equal(missingModels.status, 404);
    const projectResponse = await fetch(`${base}/api/projects`);
    assert.deepEqual(await projectResponse.json(), fixtureProjects);
    for (const project of fixtureProjects) {
      const detail = await fetch(`${base}/api/projects/${project.id}`);
      assert.equal(detail.status, 200);
      assert.deepEqual(await detail.json(), project);
      for (const suffix of ["environment", "environment/effective"]) {
        const environment = await fetch(`${base}/api/projects/${project.id}/${suffix}`);
        assert.equal(environment.status, 200);
        assert.deepEqual(await environment.json(), []);
        const missingEnvironment = await fetch(`${base}/api/projects/missing/${suffix}`);
        assert.equal(missingEnvironment.status, 404);
      }
    }
    for (const path of ["chats/completed/environment"]) {
      const environment = await fetch(`${base}/api/${path}`);
      assert.equal(environment.status, 200);
      assert.deepEqual(await environment.json(), []);
      const mutation = await fetch(`${base}/api/${path}`, { method: "PATCH", body: "[]" });
      assert.equal(mutation.status, 405);
    }
    const missingProject = await fetch(`${base}/api/projects/missing`);
    assert.equal(missingProject.status, 404);
    const notificationResponse = await fetch(`${base}/api/notifications`);
    const notificationText = await notificationResponse.text();
    for (const project of fixtureProjects) {
      assert.ok(notificationText.includes(`"ProjectID":"${project.id}"`));
    }
    for (const story of stories) {
      const detailResponse = await fetch(`${base}/api/chats/${story.id}`);
      const detailText = await detailResponse.text();
      assert.ok(detailText.includes(`"ProjectID":"${story.projectID}"`));
      assert.ok((detailText.match(/"Role":"user"/g) ?? []).length >= 3);
      const reviewResponse = await fetch(`${base}/api/chats/${story.id}/changes`);
      const reviewText = await reviewResponse.text();
      const review: unknown = JSON.parse(reviewText);
      assert.ok(typeof review === "object" && review !== null && "pulls" in review);
      assert.ok(
        typeof review.pulls === "object" && review.pulls !== null && "items" in review.pulls,
      );
      assert.deepEqual(review.pulls.items, story.pulls);
      for (const file of story.files) assert.ok(reviewText.includes(file.path));
      await fetch(`${base}/__preview/control?action=restart&chat=${story.id}`, { method: "POST" });
      await fetch(`${base}/__preview/control?action=pause&chat=${story.id}`, { method: "POST" });
      const initialResponse = await fetch(`${base}/api/chats/${story.id}/changes`);
      const initialText = await initialResponse.text();
      assert.match(initialText, /"snapshot":null/);
      assert.match(initialText, /"items":\[\]/);
    }
    const recovery = captured.find((scenario) => scenario.name === "recovery");
    assert.ok(recovery);
    const completedResponse = await fetch(`${base}/api/chats/completed`);
    const completedBefore = await completedResponse.text();
    const restartRecovery = await fetch(`${base}/__preview/control?action=restart&chat=recovery`, {
      method: "POST",
    });
    assert.equal(restartRecovery.status, 200);
    await fetch(`${base}/__preview/control?action=pause&chat=recovery`, { method: "POST" });
    const pausedResponse = await fetch(`${base}/api/chats/recovery`);
    const paused = await pausedResponse.text();
    assert.ok(recovery.frames[0]);
    const pausedDetail: unknown = JSON.parse(paused);
    assert.ok(
      typeof pausedDetail === "object" && pausedDetail !== null && "messages" in pausedDetail,
    );
    assert.ok(Array.isArray(pausedDetail.messages));
    assert.equal(pausedDetail.messages.length, recovery.frames[0].history.length);
    await delay(previewFrameMs + 100);
    const stillPaused = await fetch(`${base}/api/chats/recovery`);
    assert.equal(await stillPaused.text(), paused);
    const unchanged = await fetch(`${base}/api/chats/completed`);
    assert.equal(await unchanged.text(), completedBefore);
    await fetch(`${base}/__preview/control?action=play&chat=recovery`, { method: "POST" });
    await delay(previewFrameMs + 100);
    const resumedRecovery = await fetch(`${base}/api/chats/recovery`);
    assert.notEqual(await resumedRecovery.text(), paused);
    const badControl = await fetch(`${base}/__preview/control?action=restart&chat=unknown`, {
      method: "POST",
    });
    assert.equal(badControl.status, 400);
    const mutation = await fetch(`${base}/api/settings`, { method: "PUT", body: "{}" });
    assert.equal(mutation.status, 405);
    const unknown = await fetch(`${base}/api/unknown`);
    assert.equal(unknown.status, 404);
    const stream = await fetch(`${base}/api/chats/completed/events`, { signal: controller.signal });
    const first = await stream.body?.getReader().read();
    const text = new TextDecoder().decode(first?.value);
    assert.match(text, /event: activity/);
    assert.match(text, /"Kind":"message.runtime"/);
    const resumed = await fetch(`${base}/api/chats/completed/events`, {
      headers: { "Last-Event-ID": "99999" },
      signal: controller.signal,
    });
    const next = await resumed.body?.getReader().read();
    assert.equal(new TextDecoder().decode(next?.value), ": keep-alive\n\n");
    const restart = await fetch(`${base}/__preview/control?action=restart`, { method: "POST" });
    assert.equal(restart.status, 200);
  } finally {
    controller.abort();
    await server.close();
  }
});

test("replay timestamps are fresh without changing recorded durations or inputs", () => {
  const original = captured.find((s) => s.name === "recovery")?.frames.at(-1);
  assert.ok(original);
  const start = original.history[0]?.info.time.created;
  assert.ok(start !== undefined);
  const now = Date.now();
  const offset = now - start;
  const rebased = rebaseFrame(original, offset);
  assert.equal(rebased.history[0]?.info.time.created, now);
  assert.deepEqual(rebaseFrame(rebased, -offset), original);
  for (const [i, message] of original.history.entries()) {
    for (const [j, part] of message.parts.entries()) {
      const shifted = rebased.history[i]?.parts[j];
      if (part.type === "tool" && shifted?.type === "tool") {
        assert.deepEqual(shifted.state.input, part.state.input);
      }
    }
  }
});

test("subagent replay discovers children as tasks start and finishes their status", () => {
  const scenario = scenarios.find((item) => item.id === "subagents");
  assert.ok(scenario);
  const chats = scenario.frames.map((frame, index) =>
    chatAt(scenario, frame, index === scenario.frames.length - 1),
  );
  assert.equal(chats[0]?.subagents.length, 0);
  assert.ok(
    chats.some((chat) =>
      chat.subagents.some((agent) => agent.status === "working" && agent.durationMs === undefined),
    ),
  );
  assert.deepEqual(
    chats.at(-1)?.subagents.map((agent) => [agent.number, agent.status]),
    [
      [1, "idle"],
      [2, "idle"],
    ],
  );
});
