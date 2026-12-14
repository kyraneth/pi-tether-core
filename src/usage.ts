import { fileURLToPath } from "node:url";

const EVENT = "tether.usage";
const ENTRY = "pi-tether-core:usage/v1";
const vocabulary = fileURLToPath(new URL("./usage-events.json", import.meta.url));
const pendingKey = Symbol.for("flattrace.pi.pending");
const counters = ["input", "output", "cacheRead", "cacheWrite", "reasoning", "contextTokens", "totalTokens"] as const;
const costFields = ["input", "output", "cacheRead", "cacheWrite", "total"] as const;

type Counter = (typeof counters)[number];
export type TetherCostBasis = "list-price-estimate" | "provider-reported" | "unavailable";
type Cost = Record<(typeof costFields)[number], number | null> & { basis: TetherCostBasis; totalFromProvider?: boolean };
export type TetherUsageInput = Partial<Record<Counter, number | null>> & {
  basis: string;
  versionVerified: boolean | null;
  reason: string | null;
  /** Transport-specific numeric comparisons and provenance, never contents. */
  reconciliation?: Record<string, unknown>;
  cost?: Cost;
};

type Normalized = Record<Counter, number | null> & {
  basis: string;
  versionVerified: boolean | null;
  reason: string | null;
  reconciliation: Record<string, unknown> | null;
  cost: Cost;
};

type Transport = Pick<Normalized, "basis" | "versionVerified" | "reason" | "reconciliation" | "contextTokens" | "totalTokens">;
type Usage = Partial<Record<Counter, number | null>> & {
  cost?: Partial<Omit<Cost, "basis">> & { basis?: unknown };
  transport?: Transport;
  availability?: "reported" | "unavailable";
};

type Message = {
  role?: string;
  provider?: string;
  model?: string;
  responseModel?: unknown;
  timestamp?: number;
  usage?: Usage;
};

const unknown = { basis: "unavailable", versionVerified: null, reason: "transport usage not observed" } as const;
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const amount = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

function normalizeCost(cost: Usage["cost"]): Cost {
  const values = Object.fromEntries(costFields.map(key => [key, amount(cost?.[key])])) as Record<(typeof costFields)[number], number | null>;
  const basis: TetherCostBasis = values.total === null ? "unavailable"
    : cost?.basis === "list-price-estimate" || cost?.basis === "provider-reported" || cost?.basis === "unavailable"
      ? cost.basis
      // Pi's own message contract uses this flag to distinguish a vendor
      // total from the estimate calculated using the model catalog.
      : cost?.totalFromProvider === true ? "provider-reported"
      : cost?.totalFromProvider === false ? "list-price-estimate"
      : "unavailable";
  return { ...values, basis, ...(basis !== "unavailable" ? { totalFromProvider: basis === "provider-reported" } : {}) };
}

function normalize(data: Omit<TetherUsageInput, "cost"> & { cost?: Usage["cost"] }): Normalized {
  const values = Object.fromEntries(counters.map(key => [key, count(data[key])])) as Record<Counter, number | null>;
  const cost = normalizeCost(data.cost);
  const reasons = [data.reason];
  if (data.versionVerified === false && !data.reason) reasons.push("transport version not verified");
  if (counters.some(key => values[key] === null) && !data.reason) reasons.push("some counters were not reported or attributable");
  if (cost.basis === "unavailable") {
    const priceReason = cost.total === null ? "total price was not reported or attributable" : "total price basis was not reported";
    if (!data.reason?.split("; ").includes(priceReason)) reasons.push(priceReason);
  }
  return {
    ...values, basis: data.basis, versionVerified: data.versionVerified,
    reason: reasons.filter(Boolean).join("; ") || null,
    reconciliation: data.reconciliation ?? null,
    cost,
  };
}

// Pi's native usage slots may start as all-zero placeholders. With no
// transport provenance, copy only allowlisted scalar observations and do not
// turn an unwitnessed zero skeleton into a free turn. Costs and token counters
// have independent evidence; context occupancy doesn't establish token spend.
function nativeUsage(usage: Usage | undefined): TetherUsageInput {
  if (!usage) return unknown;
  const prices = normalizeCost(usage.cost);
  const availability = usage.availability === "reported" || usage.availability === "unavailable" ? usage.availability : null;
  const hasSpend = counters.some(key => {
    const value = count(usage[key]);
    return key !== "contextTokens" && value !== null && (value > 0 || availability === "reported");
  });
  const hasContext = hasSpend || (count(usage.contextTokens) ?? 0) > 0;
  const totalFromProvider = usage.cost?.totalFromProvider;
  const costBasis = usage.cost?.basis;
  const providerPrice = costBasis === "provider-reported" || (costBasis !== "list-price-estimate" && totalFromProvider === true);
  const estimatedPrice = costBasis === "list-price-estimate" || totalFromProvider === false;
  // Pi calculates catalog cost even from its initial zero counters. The
  // calculation is not independent evidence; a provider-reported amount is.
  const hasPrice = costFields.some(key => prices[key] !== null &&
    (providerPrice || (estimatedPrice ? hasSpend : prices[key] > 0)));
  const rawCounters = finiteFields(counters, usage);
  const rawCost = finiteFields(costFields, usage.cost);
  const reconciliation = { native: {
    availability, counters: rawCounters, cost: rawCost,
    ...(typeof totalFromProvider === "boolean" ? { totalFromProvider } : {}),
    ...(costBasis === "provider-reported" || costBasis === "list-price-estimate" || costBasis === "unavailable" ? { costBasis } : {}),
  } };
  if (!hasSpend && !hasContext && !hasPrice) {
    const hasZero = [...Object.values(rawCounters), ...Object.values(rawCost)].includes(0);
    return { ...unknown, reason: hasZero ? "native usage has only unconfirmed zeros or invalid values" : "native usage has no attributable counters or prices", reconciliation };
  }
  return {
    ...Object.fromEntries(counters.map(key => [key, (key === "contextTokens" ? hasContext : hasSpend) ? count(usage[key]) : null])),
    cost: hasPrice ? prices : undefined,
    basis: "pi-reported", versionVerified: null,
    reason: availability === "unavailable" ? "native counters or prices disagree with unavailable flag; transport provenance not supplied" : "transport provenance not supplied",
    reconciliation,
  };
}

function finiteFields(keys: readonly string[], source: object | undefined) {
  return Object.fromEntries(keys.flatMap(key => {
    const value = (source as Record<string, unknown> | undefined)?.[key];
    return typeof value === "number" && Number.isFinite(value) ? [[key, value]] : [];
  }));
}

/** Write the normal Pi usage fields and attach provenance without changing its usage shape. */
export function applyTetherUsage(message: Message, data: TetherUsageInput): void {
  const value = normalize(data);
  const { input, output, cacheRead, cacheWrite, reasoning, contextTokens, totalTokens, cost,
    basis, versionVerified, reason, reconciliation } = value;
  message.usage = {
    ...message.usage, input, output, cacheRead, cacheWrite, reasoning,
    // Pi expects a number here and uses reported context occupancy for compaction.
    // The transport record carries the actual nullable counters independently.
    totalTokens: contextTokens ?? totalTokens ?? 0,
    cost,
    availability: [input, output, cacheRead, cacheWrite, reasoning, totalTokens].some(n => n !== null) ? "reported" : "unavailable",
    transport: { basis, versionVerified, reason, reconciliation, contextTokens, totalTokens },
  } as Usage;
}

export type TetherStepInput = TetherUsageInput & {
  model: string;
  responseModel?: string | null;
  idx: number;
  timestamp: string | null;
  /** Transport-native join key(s), e.g. vendor conversation and prompt baseline. */
  source: Record<string, unknown>;
  /** Keep readable evidence without inventing a Pi turn association. */
  unboundTurn?: boolean;
};

type Session = {
  sessionManager: { getSessionId(): string; getLeafId(): string | null };
};
type Events = {
  session_start: unknown;
  turn_start: { turnIndex: number; timestamp: number };
  message_end: { message: Message };
  turn_end: { message: Message; messageEntryId: string };
};
type UsagePi = {
  appendEntry(type: string, data: unknown): void;
  on<K extends keyof Events>(name: K, handler: (event: Events[K], ctx: Session) => void): void;
};
type Trace = { registerVocabulary(path: string): void; emitPoint(event: string, data: unknown): unknown };
const globals = globalThis as typeof globalThis & { __flattrace_pi?: Trace; [pendingKey]?: { kind: "vocabulary"; path: string }[] };

/** Each tether registers once per extension factory. No recorder import or startup. */
export function registerTetherUsage(pi: UsagePi, provider: string) {
  const trace = globals.__flattrace_pi;
  if (typeof trace?.registerVocabulary === "function") {
    try { trace.registerVocabulary(vocabulary); }
    catch (error) { console.warn("[pi-tether-core] flattrace usage vocabulary was not registered:", String(error)); }
  } else {
    const pending = globals[pendingKey] ??= [];
    if (!pending.some(entry => entry.kind === "vocabulary" && entry.path === vocabulary))
      pending.push({ kind: "vocabulary", path: vocabulary });
  }
  let session: Session | undefined;
  let activeTurn: { index: number; timestamp: number; parentEntryId: string | null } | null = null;
  pi.on("session_start", (_event, ctx) => { session = ctx; activeTurn = null; });
  pi.on("turn_start", (event, ctx) => {
    activeTurn = { index: event.turnIndex, timestamp: event.timestamp, parentEntryId: ctx.sessionManager.getLeafId() };
  });
  let reportedTraceFailure = false;
  function record(data: object) {
    pi.appendEntry(ENTRY, data);
    try { globals.__flattrace_pi?.emitPoint?.(EVENT, data); }
    catch (error) {
      if (!reportedTraceFailure) {
        reportedTraceFailure = true;
        console.warn("[pi-tether-core] flattrace usage point failed; journal retained:", String(error));
      }
    }
  }

  pi.on("message_end", (event) => {
    const message = event.message;
    if (message.role !== "assistant" || message.provider !== provider || message.usage?.transport) return;
    applyTetherUsage(message, nativeUsage(message.usage));
  });
  pi.on("turn_end", (event, ctx) => {
    const turn = activeTurn;
    activeTurn = null;
    const message = event.message;
    const usage = message.usage;
    const transport = usage?.transport;
    if (message.role !== "assistant" || message.provider !== provider || !transport) return;
    record({
      scope: "turn", sessionId: ctx.sessionManager.getSessionId(), turn,
      messageEntryId: event.messageEntryId, idx: null, timestamp: message.timestamp ?? null,
      provider, model: message.model ?? null, responseModel: typeof message.responseModel === "string" ? message.responseModel : null,
      source: null,
      ...normalize({ ...usage, ...transport, reconciliation: transport.reconciliation ?? undefined, cost: usage.cost }),
    });
  });

  return {
    /** Bind observations to the initiating Pi turn even if a transport flushes at teardown. */
    captureStepRecorder() {
      const sessionId = session?.sessionManager.getSessionId();
      const turn = activeTurn;
      return (step: TetherStepInput) => {
        if (!sessionId || session?.sessionManager.getSessionId() !== sessionId) return;
        record({
          scope: "step", sessionId, turn: step.unboundTurn ? null : turn, messageEntryId: null,
          idx: step.idx, timestamp: step.timestamp, source: step.source,
          provider, model: step.model, responseModel: step.responseModel ?? null,
          ...normalize(step),
        });
      };
    },
  };
}
