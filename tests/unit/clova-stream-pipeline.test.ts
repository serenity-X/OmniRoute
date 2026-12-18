import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// CLOVA's streaming gateway forwards only the `data:` payload of each SSE frame, so the
// translator must recognize a token/result frame without the `event:` name. These tests
// exercise the translator with data-only frames and through the real translate-mode stream
// pipeline (`createSSEStream`), where the event name is dropped.
const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-clova-pipeline-"));
process.env.DATA_DIR = TEST_DATA_DIR;

const core = await import("../../src/lib/db/core.ts");
const { convertClovaToOpenAI } =
  await import("../../open-sse/translator/response/clova-to-openai.ts");
const { createSSEStream } = await import("../../open-sse/utils/stream.ts");
const { FORMATS } = await import("../../open-sse/translator/formats.ts");

const encoder = new TextEncoder();

type Chunk = {
  choices?: Array<{ delta?: Record<string, unknown>; finish_reason?: string | null }>;
};

function frame(event: string, data: unknown): string {
  return `id: a\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

const tokenData = (content: string) => ({
  message: { role: "assistant", content },
  finishReason: null,
  created: 1,
  seed: 1,
  usage: null,
});

const resultData = (content: string) => ({
  message: { role: "assistant", content },
  finishReason: "stop",
  created: 1,
  seed: 1,
  usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
});

function sourceOf(chunks: string[]) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collectStream(frames: string[]) {
  const failures: Array<{ status?: number; message?: string }> = [];
  const stream = createSSEStream({
    mode: "translate",
    targetFormat: FORMATS.CLOVA,
    sourceFormat: FORMATS.OPENAI,
    provider: "clova-studio",
    model: "HCX-005",
    body: { messages: [{ role: "user", content: "hi" }], stream: true },
    onFailure: (failure) => {
      failures.push({ status: failure.status, message: failure.message });
      return true;
    },
  } as never);

  const reader = sourceOf(frames)
    .pipeThrough(stream as never)
    .getReader();
  const decoder = new TextDecoder();
  let output = "";
  let error: Error | null = null;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      output += decoder.decode(value, { stream: true });
    }
  } catch (caught) {
    error = caught as Error;
  }

  const chunks = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:") && line !== "data: [DONE]")
    .map((line) => JSON.parse(line.slice(5).trim()) as Chunk);
  return { chunks, error, failures };
}

function answerText(chunks: Chunk[]): string {
  return chunks
    .map((chunk) => chunk.choices?.[0]?.delta?.content)
    .filter((value): value is string => typeof value === "string")
    .join("");
}

function finishReasons(chunks: Chunk[]): Array<string | null | undefined> {
  return chunks
    .map((chunk) => chunk.choices?.[0]?.finish_reason)
    .filter((reason) => reason !== null && reason !== undefined);
}

test.after(() => {
  core.resetDbInstance();
  if (fs.existsSync(TEST_DATA_DIR)) {
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("clova pipeline: a data-only token frame is recognized as a token event", () => {
  const chunk = convertClovaToOpenAI(tokenData("hi"), {}) as Chunk;
  assert.equal(chunk.choices?.[0]?.delta?.content, "hi");
});

test("clova pipeline: a data-only result frame delivers its snapshot once", () => {
  const state = {};
  const out = convertClovaToOpenAI(resultData("hello"), state) as Chunk[];
  assert.ok(Array.isArray(out));
  assert.equal(out[0].choices?.[0]?.delta?.content, "hello");
  assert.equal(out[1].choices?.[0]?.finish_reason, "stop");
});

test("clova pipeline: a result-only stream reaches the client with its answer", async () => {
  const { chunks, error } = await collectStream([frame("result", resultData("hello"))]);
  assert.equal(error, null);
  assert.equal(answerText(chunks), "hello");
  assert.deepEqual(finishReasons(chunks), ["stop"]);
});

test("clova pipeline: a token stream followed by result yields the answer once", async () => {
  const { chunks, error } = await collectStream([
    frame("token", tokenData("he")),
    frame("token", tokenData("llo")),
    frame("result", resultData("hello")),
  ]);
  assert.equal(error, null);
  assert.equal(answerText(chunks), "hello");
  assert.deepEqual(finishReasons(chunks), ["stop"]);
});

test("clova pipeline: reasoning-only tokens do not suppress the result answer", async () => {
  const { chunks, error } = await collectStream([
    frame("token", {
      message: { role: "assistant", thinkingContent: "why" },
      finishReason: null,
      usage: null,
    }),
    frame("result", resultData("hello")),
  ]);
  assert.equal(error, null);
  assert.equal(answerText(chunks), "hello");
});

test("clova pipeline: an in-stream 429 keeps its rate-limit class", async () => {
  const { error, failures } = await collectStream([
    frame("error", { status: { code: "42900", message: "Rate limit" }, result: null }),
  ]);
  assert.match(String(error?.message), /Rate limit/);
  assert.equal(failures[0]?.status, 429);
});
