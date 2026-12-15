import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import type { Session, SessionMessage } from "@opencode/sdk";

const binary = process.env.OPENCODE_BIN ?? "opencode";
const root = await mkdtemp(join(tmpdir(), "flora-compaction-"));
const workspace = join(root, "workspace");
await mkdir(workspace);
let requests: string[] = [];
let first = true;
const summary = `## Objective
- Continue the same task.

## Work State
### Completed
- Recorded the password.

## Next Move
1. Continue the project.

## Important Context
- The project password is marigold.`;
const provider = createServer((req, res) => {
  // oxlint-disable-next-line promise/prefer-await-to-then -- HTTP handlers do not await a returned promise.
  void respond().catch(() => {
    res.writeHead(500);
    res.end();
  });
  async function respond() {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString();
    requests.push(body);
    const compacting = body.includes("structured summary");
    const input = first ? 30_000 : 100;
    first = false;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (type: string, data: object) =>
      res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", {
      message: {
        id: `msg_${requests.length}`,
        type: "message",
        role: "assistant",
        content: [],
        model: "claude-sonnet-4-6",
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: input, output_tokens: 0 },
      },
    });
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", {
      index: 0,
      delta: {
        type: "text_delta",
        text: compacting ? summary : "The project password is marigold.",
      },
    });
    send("content_block_stop", { index: 0 });
    send("message_delta", {
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 10 },
    });
    send("message_stop", {});
    res.end();
  }
});
await new Promise<void>((resolve) => {
  provider.listen(0, "127.0.0.1", resolve);
});
const address = provider.address();
assert.ok(address !== null && typeof address !== "string");
const configDir = join(root, "config", "opencode");
await mkdir(configDir, { recursive: true });
const config = {
  model: "anthropic/claude-sonnet-4-6",
  small_model: "anthropic/claude-sonnet-4-6",
  enabled_providers: ["anthropic"],
  permission: "allow",
  share: "disabled",
  autoupdate: false,
  provider: {
    anthropic: {
      options: { baseURL: `http://127.0.0.1:${address.port}/v1`, apiKey: "offline-fixture" },
    },
  },
};
const env = {
  OPENCODE_SERVER_PASSWORD: "fixture",
  PATH: process.env.PATH,
  HOME: root,
  XDG_CONFIG_HOME: join(root, "config"),
  XDG_DATA_HOME: join(root, "data"),
  XDG_CACHE_HOME: join(root, "cache"),
  XDG_STATE_HOME: join(root, "state"),
  OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
  OPENCODE_DISABLE_PROJECT_CONFIG: "true",
  OPENCODE_DISABLE_MODELS_FETCH: "true",
};
let child: ReturnType<typeof spawn> | undefined;
function start() {
  child = spawn(binary, ["serve", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: workspace,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const running = child;
  return new Promise<string>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => {
      reject(new Error(output));
    }, 30_000);
    running.stdout?.on("data", (chunk) => {
      output += String(chunk);
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(output);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    running.stderr?.on("data", (chunk) => {
      output += String(chunk);
    });
    running.once("error", reject);
    running.once("exit", () => {
      clearTimeout(timer);
      reject(new Error(output));
    });
  });
}
async function stop() {
  if (!child) return;
  const running = child;
  child = undefined;
  running.kill();
  await new Promise<void>((resolve) => {
    running.once("exit", () => {
      resolve();
    });
  });
}
let base = "";
async function api<T>(path: string, method = "GET", body?: object) {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from("opencode:fixture").toString("base64")}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  assert.ok(response.ok, `${path}: ${response.status} ${await response.clone().text()}`);
  const value: unknown = response.status === 204 ? undefined : await response.json();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The fixture checks returned values at each call site.
  return value as T;
}
async function reserve(buffer?: number) {
  await writeFile(
    join(configDir, "opencode.json"),
    JSON.stringify({ compaction: { buffer, background: false } }),
  );
  await api("/location/reload", "POST");
}
async function turn(id: string, text: string) {
  await api(`/session/${id}/prompt`, "POST", { text });
  await api(`/experimental/session/${id}/wait`, "POST");
}
try {
  // oxlint-disable-next-line typescript/strict-void-return -- Node promisify accepts execFile callback overloads.
  const { stdout: version } = await promisify(execFile)(binary, ["--version"], { env });
  assert.equal(version.trim(), "opencode v2.5.1");
  base = await start();
  for (const custom of [false, true]) {
    await reserve();
    requests = [];
    first = true;
    const { data: session } = await api<{ data: typeof Session.Info.Encoded }>("/session", "POST", {
      title: "Compaction check",
    });
    await turn(session.id, "Remember the project password is marigold.");
    if (custom) {
      const { data } = await api<{ data: { id: string; limit: { context: number } }[] }>("/model");
      const model = data.find((m) => m.id === "claude-sonnet-4-6");
      assert.ok(model);
      await reserve(model.limit.context - 25_000);
      await stop();
      base = await start();
    }
    await turn(session.id, "Continue our project and keep its password.");
    const { data: history } = await api<{ data: (typeof SessionMessage.Info.Encoded)[] }>(
      `/session/${session.id}/message`,
    );
    assert.equal(history[0]?.type, "idle");
    assert.ok(history.some((m) => m.type === "assistant" && m.finish === "stop"));
    console.log(
      custom ? "Custom buffer after restart" : "Default buffer",
      history.map((m) => m.type),
    );
    assert.equal(
      history.some((m) => m.type === "compaction" && m.status === "completed"),
      custom,
    );
    assert.ok(
      history.some(
        (m) => m.type === "user" && m.text === "Remember the project password is marigold.",
      ),
    );
    if (custom) {
      assert.ok(
        requests.at(-1)?.includes("Recorded the password.") === true,
        "continuation receives the saved summary",
      );
    }
    await delay(100);
  }
} finally {
  await stop();
  provider.closeAllConnections();
  provider.close();
  await rm(root, { recursive: true, force: true });
}
