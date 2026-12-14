import { afterEach, expect, it, vi } from "vitest";
import { applyTetherUsage, registerTetherUsage } from "../src/usage.js";

const global = globalThis as any;
const pending = Symbol.for("flattrace.pi.pending");
afterEach(() => { delete global[pending]; delete global.__flattrace_pi; });

it("keeps unknown slots and costs null while preserving true zero and Pi's occupancy", () => {
  const message: any = { usage: { cacheWrite1h: 4 } };
  applyTetherUsage(message, { input: 50, output: 0, cacheWrite: 4, contextTokens: 74,
    basis: "recorded", versionVerified: false, reason: null });
  expect(message.usage).toMatchObject({
    input: 50, output: 0, cacheWrite: 4, cacheWrite1h: 4, cacheRead: null, reasoning: null,
    totalTokens: 74, availability: "reported", cost: { total: null, basis: "unavailable" },
    transport: { totalTokens: null, contextTokens: 74, basis: "recorded", versionVerified: false,
      reason: expect.stringMatching(/not verified/) },
  });
});

it.each([
  ["list-price-estimate", 0, false, "list-price-estimate"],
  ["provider-reported", 0, true, "provider-reported"],
  ["list-price-estimate", null, undefined, "unavailable"],
  ["adapter-specific-label", 1, undefined, "unavailable"],
] as const)("keeps prices while constraining the cost basis (%s, total %s)", (basis, total, fromProvider, expected) => {
  const message: any = {};
  applyTetherUsage(message, { basis: "recorded", versionVerified: null, reason: null,
    cost: { input: 0, output: 0, cacheRead: null, cacheWrite: null, total, basis } as any });
  expect(message.usage.cost).toMatchObject({ input: 0, cacheRead: null, total, basis: expected });
  expect(message.usage.cost.totalFromProvider).toBe(fromProvider);
});

function journalTurn(usage?: any, transportInput?: Parameters<typeof applyTetherUsage>[1]) {
  const hooks = new Map<string, Function>();
  const appendEntry = vi.fn();
  const emitPoint = vi.fn();
  registerTetherUsage({ appendEntry, on: (event: string, handler: Function) => { hooks.set(event, handler); } }, "provider");
  global.__flattrace_pi = { emitPoint }; // recorder loaded last
  const ctx = { sessionManager: { getSessionId: () => "session", getLeafId: () => "prompt" } };
  const fire = (event: string, data = {}) => hooks.get(event)!(data, ctx);
  fire("session_start");
  fire("turn_start", { turnIndex: 1, timestamp: 100 });
  const message: any = { role: "assistant", provider: "provider", model: "model", usage };
  if (transportInput) applyTetherUsage(message, transportInput);
  fire("message_end", { message });
  fire("turn_end", { message, messageEntryId: "reply" });
  expect(appendEntry).toHaveBeenCalledExactlyOnceWith("pi-tether-core:usage/v1", expect.any(Object));
  const row = appendEntry.mock.calls[0][1];
  expect(row).toMatchObject({ scope: "turn", sessionId: "session", messageEntryId: "reply", turn: { index: 1 } });
  expect(emitPoint).toHaveBeenCalledExactlyOnceWith("tether.usage", row);
  expect(row.reason).toBe(message.usage.transport.reason);
  return { row, usage: message.usage };
}

it("retains readable unchecked transport counters, the assumed interpretation, and raw evidence", () => {
  const raw = { prompt: 1000, cached: 200, completion: 100 };
  const { row } = journalTurn(undefined, {
    basis: "terminal-delta", versionVerified: false, reason: "unchecked build; assumed per-turn semantics",
    input: raw.prompt - raw.cached, cacheRead: raw.cached, output: raw.completion,
    totalTokens: raw.prompt + raw.completion,
    reconciliation: { interpretation: "assumed-per-turn-delta", raw },
    cost: { input: 0.24, output: 0.12, cacheRead: 0.02, cacheWrite: null, total: 0.38, basis: "list-price-estimate" },
  });
  expect(row).toMatchObject({ input: 800, cacheRead: 200, output: 100, cacheWrite: null, totalTokens: 1100,
    basis: "terminal-delta", versionVerified: false, reason: "unchecked build; assumed per-turn semantics",
    reconciliation: { interpretation: "assumed-per-turn-delta", raw }, cost: { total: 0.38, basis: "list-price-estimate" } });
});

it("keeps partial usage separate from the Pi compaction slot and explains missing price", () => {
  const { row, usage } = journalTurn(undefined, { input: 50, output: 0, contextTokens: 74,
    basis: "stream", versionVerified: null, reason: null });
  expect(usage.totalTokens).toBe(74);
  expect(row).toMatchObject({ input: 50, output: 0, cacheRead: null, cacheWrite: null, reasoning: null,
    contextTokens: 74, totalTokens: null, basis: "stream", versionVerified: null, cost: { total: null, basis: "unavailable" },
    reason: "some counters were not reported or attributable; total price was not reported or attributable" });
});

it("preserves a native Pi message with no transport or availability flag", () => {
  const native = { input: 80, output: 5, cacheRead: 20, cacheWrite: 0, totalTokens: 105 };
  const cost = { input: 0.25, output: 0.05, cacheWrite: 0, total: 0.30 };
  const { row, usage } = journalTurn({ ...native, cost: { ...cost, totalFromProvider: true } });
  expect(usage).toMatchObject({ ...native, availability: "reported" });
  expect(row).toMatchObject({ ...native, reasoning: null, contextTokens: null,
    basis: "pi-reported", versionVerified: null, reason: "transport provenance not supplied",
    reconciliation: { native: { availability: null, counters: native, cost, totalFromProvider: true } },
    cost: { ...cost, basis: "provider-reported", totalFromProvider: true } });
});

it.each([{}, { totalFromProvider: false }])("distinguishes confirmed native zeros from Pi placeholders (%j)", flags => {
  const zeros = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const confirmed = journalTurn({ ...zeros, availability: "reported", cost: { ...cost, totalFromProvider: true } });
  expect(confirmed.row).toMatchObject({ ...zeros, basis: "pi-reported", versionVerified: null,
    cost: { ...cost, basis: "provider-reported" }, reconciliation: { native: { availability: "reported", counters: zeros } } });
  const unconfirmed = journalTurn({ ...zeros, cost: { ...cost, ...flags } });
  expect(unconfirmed.usage).toMatchObject({ availability: "unavailable", totalTokens: 0 }); // Pi's compatibility slot only
  expect(unconfirmed.row).toMatchObject({ input: null, output: null, cacheRead: null, cacheWrite: null, totalTokens: null,
    basis: "unavailable", versionVerified: null, reason: expect.stringMatching(/unconfirmed zeros/),
    cost: { input: null, output: null, cacheRead: null, cacheWrite: null, total: null, basis: "unavailable" } });
  expect(unconfirmed.row.reconciliation.native).toEqual({ availability: null, counters: zeros, cost, ...flags });
});

it("reports an observed total without inventing token splits", () => {
  const { row, usage } = journalTurn({ totalTokens: 105, cost: { total: 0.3, totalFromProvider: false } });
  expect(usage).toMatchObject({ availability: "reported", totalTokens: 105 });
  expect(row).toMatchObject({ totalTokens: 105, input: null, output: null, cacheRead: null, cacheWrite: null, reasoning: null,
    basis: "pi-reported", cost: { total: 0.3, basis: "list-price-estimate" } });
});

it("keeps a provider-reported zero price even without reported token counts", () => {
  const { row } = journalTurn({ cost: { total: 0, totalFromProvider: true } });
  expect(row).toMatchObject({ totalTokens: null, input: null, output: null,
    basis: "pi-reported", cost: { total: 0, basis: "provider-reported" } });
});

it("does not infer spend from context occupancy or a known price alone", () => {
  const { row, usage } = journalTurn({ input: 0, totalTokens: 0, contextTokens: 74, cost: { total: 0.3 } });
  expect(usage.totalTokens).toBe(74);
  expect(row).toMatchObject({ input: null, totalTokens: null, contextTokens: 74, basis: "pi-reported", versionVerified: null,
    cost: { total: 0.3, basis: "unavailable" }, reason: expect.stringMatching(/total price basis was not reported/) });
});

it("retains an observed zero price component without inventing a total", () => {
  const { row } = journalTurn({ output: 7, cost: { input: 0, basis: "list-price-estimate" } });
  expect(row).toMatchObject({ input: null, output: 7, totalTokens: null, basis: "pi-reported", versionVerified: null,
    cost: { input: 0, total: null, basis: "unavailable" }, reason: expect.stringMatching(/total price was not reported/) });
});

it("retains credible values and flags contradictory availability; never turns malformed values into counters", () => {
  const { row } = journalTurn({ availability: "unavailable", input: 7, output: -5, cacheRead: 0, cacheWrite: 1.25,
    reasoning: Number.NaN, totalTokens: "not a counter", unknownField: "not evidence", cost: { input: -3, total: 0.7 } });
  expect(row).toMatchObject({ input: 7, output: null, cacheRead: 0, cacheWrite: null, reasoning: null, totalTokens: null,
    basis: "pi-reported", versionVerified: null, reason: expect.stringMatching(/disagree with unavailable flag/),
    cost: { input: null, total: 0.7, basis: "unavailable" } });
  expect(row.reconciliation.native).toEqual({ availability: "unavailable", counters: { input: 7, output: -5, cacheRead: 0, cacheWrite: 1.25 },
    cost: { input: -3, total: 0.7 } });
});

it("distinguishes absent usage from a malformed native payload", () => {
  const absent = journalTurn();
  const malformed = journalTurn({ input: -5, cost: { total: "not an amount" } });
  for (const { row } of [absent, malformed]) expect(row).toMatchObject({ basis: "unavailable", versionVerified: null,
    input: null, output: null, totalTokens: null, cost: { total: null, basis: "unavailable" },
    reason: expect.stringMatching(/total price was not reported/) });
  expect(absent.row.reconciliation).toBeNull();
  expect(malformed.row.reconciliation.native).toEqual({ availability: null, counters: { input: -5 }, cost: {} });
});

it("always explains unavailable price when all token counters are known", () => {
  const observed = { input: 80, output: 5, cacheRead: 20, cacheWrite: 0, reasoning: 0, contextTokens: 100, totalTokens: 105 };
  const { row } = journalTurn(undefined, { ...observed, basis: "terminal", versionVerified: true, reason: null });
  expect(row).toMatchObject({ ...observed, basis: "terminal", versionVerified: true, reconciliation: null,
    cost: { total: null, basis: "unavailable" }, reason: "total price was not reported or attributable" });
});

it("writes identical journal and selected-recorder evidence and correlates exact assistant entries", () => {
  const hooks = new Map<string, Function>();
  const appendEntry = vi.fn();
  const pi = { appendEntry, on: (event: string, handler: Function) => { hooks.set(event, handler); } };
  const { captureStepRecorder } = registerTetherUsage(pi, "provider");
  expect(global[pending]).toEqual([{ kind: "vocabulary", path: expect.stringMatching(/usage-events\.json$/) }]);
  const emitPoint = vi.fn();
  global.__flattrace_pi = { emitPoint }; // recorder loaded last
  let sessionId = "one";
  const ctx = { sessionManager: { getSessionId: () => sessionId, getLeafId: () => "prompt" } };
  const fire = (event: string, data = {}) => hooks.get(event)!(data, ctx);
  fire("session_start");
  fire("turn_start", { turnIndex: 0, timestamp: 100 });
  const recordStep = captureStepRecorder();
  recordStep({ idx: 42, timestamp: null, model: "asked", input: 30, source: { conversation: "vendor" },
    basis: "step", versionVerified: false, reason: "unchecked" });
  const message: any = { role: "assistant", provider: "provider", model: "asked", responseModel: "real", timestamp: 120 };
  fire("message_end", { message });
  fire("turn_end", { message, messageEntryId: "message" });
  expect(message.usage).toMatchObject({ input: null, output: null, cost: { total: null }, availability: "unavailable" });
  const journal = appendEntry.mock.calls.map(([type, data]) => { expect(type).toBe("pi-tether-core:usage/v1"); return data; });
  expect(journal).toEqual(emitPoint.mock.calls.map(([event, data]) => { expect(event).toBe("tether.usage"); return data; }));
  expect(journal).toMatchObject([
    { scope: "step", idx: 42, sessionId: "one", turn: { index: 0, timestamp: 100, parentEntryId: "prompt" }, input: 30 },
    { scope: "turn", sessionId: "one", messageEntryId: "message", model: "asked", responseModel: "real", input: null },
  ]);
  // The recorder may reload with a new context around the same native session.
  hooks.get("session_start")!({}, { ...ctx });
  const late = { idx: 44, timestamp: null, model: "asked", input: 2, source: {},
    basis: "step", versionVerified: null, reason: null };
  recordStep(late);
  expect(appendEntry.mock.calls.at(-1)?.[1]).toMatchObject({ turn: { index: 0 }, idx: 44 });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    emitPoint.mockImplementation(() => { throw new Error("writer failed"); });
    recordStep({ ...late, idx: 45, unboundTurn: true });
    recordStep({ ...late, idx: 46 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(appendEntry.mock.calls.at(-2)?.[1]).toMatchObject({ turn: null, idx: 45 });
  } finally { warn.mockRestore(); }

  sessionId = "two";
  recordStep({ ...late, idx: 47 });
  expect(appendEntry).toHaveBeenCalledTimes(5);
});
