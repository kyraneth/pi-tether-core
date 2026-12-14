import { readFileSync } from "node:fs";

/** Facts about an adapter's default route, not every optional or degraded mode. */
export interface PiTetherFacts {
  prompt: "exact" | "moved-unchanged";
  additions?: readonly PromptAddition[];
  tools: "pi";
  history: "pi";
  /** Client or API name, including "official" where that is part of the claim. */
  client: string;
  /** Subscription name, or null for a native API-key provider. */
  subscription: string | null;
  /** Required for API-key access, absent for a subscription. */
  apiKeyIssuer?: string;
  /** Declare when an empty temporary client workspace belongs in the description. */
  workspace?: "empty-temp";
}

const prompts = {
  exact: {
    clause: "Pi's exact system prompt",
    statement: "Preserves Pi's system prompt text byte for byte.",
  },
  "moved-unchanged": {
    clause: "two parts of Pi's system prompt moved unchanged into the first user message",
    statement: "Moves two parts of Pi's system prompt unchanged into the first user message.",
  },
} satisfies Record<PiTetherFacts["prompt"], { clause: string; statement: string }>;

const promptAdditions = {
  "client-guidance": {
    clause: "the client's own guidance",
    statement: "- **Client guidance:** The client adds its own instructions or context.",
  },
  "tether-note": {
    clause: "tether instructions",
    statement: "- **Tether note:** The tether adds its own instructions to the system prompt.",
  },
};

type PromptAddition = keyof typeof promptAdditions;
const additionKinds = Object.keys(promptAdditions) as PromptAddition[];
const requiredFields = ["prompt", "tools", "history", "client", "subscription"];
const fields = [...requiredFields, "additions", "apiKeyIssuer", "workspace"];

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function isName(value: unknown): value is string {
  return typeof value === "string" && value !== "" && value.trim() === value && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}

function parseFacts(input: unknown): PiTetherFacts {
  const facts = record(input, "package.json piTether");
  for (const key of Object.keys(facts)) {
    if (!fields.includes(key)) throw new TypeError(`Unknown piTether fact: ${key}`);
  }
  for (const key of requiredFields) {
    if (!Object.hasOwn(facts, key)) throw new TypeError(`Missing piTether.${key}`);
  }
  const { prompt, tools, history, client, subscription, workspace, apiKeyIssuer, additions } = facts;
  if (prompt !== "exact" && prompt !== "moved-unchanged") {
    throw new TypeError("piTether.prompt must be exact or moved-unchanged");
  }
  if (additions !== undefined && (!Array.isArray(additions) ||
    [...additions].some((value) => !additionKinds.includes(value)) || new Set(additions).size !== additions.length)) {
    throw new TypeError("piTether.additions must list distinct client-guidance and/or tether-note facts");
  }
  if (tools !== "pi") throw new TypeError('piTether.tools must be "pi"');
  if (history !== "pi") throw new TypeError('piTether.history must be "pi"');
  if (!isName(client)) throw new TypeError("piTether.client must be a nonempty one-line name");
  if (subscription !== null && !isName(subscription)) {
    throw new TypeError("piTether.subscription must be a nonempty one-line name or null for API-key access");
  }
  if (workspace !== undefined && workspace !== "empty-temp") {
    throw new TypeError('piTether.workspace must be omitted or "empty-temp"');
  }
  if (subscription === null ? !isName(apiKeyIssuer) : apiKeyIssuer !== undefined) {
    throw new TypeError("piTether.apiKeyIssuer must name the issuer for API-key access only");
  }
  return {
    prompt, tools, history, client, subscription, workspace,
    apiKeyIssuer: typeof apiKeyIssuer === "string" ? apiKeyIssuer : undefined,
    additions: additionKinds.filter((kind) => Array.isArray(additions) && additions.includes(kind)),
  };
}

function access(facts: PiTetherFacts): string {
  return facts.subscription === null ? `your ${facts.apiKeyIssuer} API key` : `your ${facts.subscription} subscription`;
}

function compose(facts: PiTetherFacts): string {
  const workspace = facts.workspace === "empty-temp" ? " in an empty temporary workspace" : "";
  const additions = facts.additions ?? [];
  const prompt = facts.prompt === "exact" && additions.length ? "Pi's system prompt preserved" : prompts[facts.prompt].clause;
  const extra = additions.length ? `, plus ${additions.map((kind) => promptAdditions[kind].clause).join(" and ")}` : "";
  return `Use ${access(facts)} in Pi through the ${facts.client}${workspace}; Pi runs your tools and keeps your history, with ${prompt}${extra}.`;
}

function packageFacts(root: URL): { facts: PiTetherFacts; description: unknown } {
  const manifest = record(readJson(new URL("package.json", root)), "package.json");
  return { facts: parseFacts(manifest.piTether), description: manifest.description };
}

/** Derive the canonical one-line description from an adapter's piTether facts. */
export function deriveTetherDescription(input: unknown): string {
  return compose(parseFacts(input));
}

function readJson(path: URL | string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function expectText(label: string, actual: unknown, expected: string): void {
  if (actual !== expected) {
    throw new Error(`${label} differs from the description derived from piTether.\nExpected: ${expected}\nActual: ${JSON.stringify(actual)}`);
  }
}

/**
 * Check a package-root directory URL (including trailing slash). It must have a
 * README title, tagline with a Pi link, and How it works section with a lead list
 * backing the facts. Check META.json if present, or require the supplied card.
 */
export function assertTetherDescription(root: URL, metaPath?: URL | string): void {
  const { facts, description } = packageFacts(root);
  const expected = compose(facts);
  expectText("package.json description", description, expected);

  const readme = readFileSync(new URL("README.md", root), "utf8").replaceAll("\r\n", "\n");
  const [title, tagline, heading, list] = readme.split(/\n[ \t]*\n/);
  if (!title || !/^# [^\n]+$/.test(title)) throw new Error("README.md must start with an H1 title");
  expectText("README.md tagline", tagline, expected.replace(" in Pi through ", " in [Pi](https://pi.dev) through "));
  if (heading !== "## How it works") throw new Error("README.md must follow its tagline with a How it works section");
  const statements = [
    `- **Client:** Uses the ${facts.client}.`,
    `- **Access:** Uses ${access(facts)}.`,
    `- **System prompt:** ${prompts[facts.prompt].statement}`,
    ...(facts.additions ?? []).map((kind) => promptAdditions[kind].statement),
    "- **Tools:** Pi runs your tools.",
    "- **History:** Pi keeps your conversation history.",
    ...(facts.workspace === "empty-temp" ? ["- **Workspace:** The client starts in an empty temporary workspace."] : []),
  ];
  const lines = list?.trimEnd().split("\n") ?? [];
  for (const statement of statements) {
    if (!lines.includes(statement)) throw new Error(`README.md is missing a statement backing piTether: ${statement}`);
  }
  for (const line of lines) {
    if (!statements.includes(line)) throw new Error(`README.md has an unexpected statement in the tether facts list: ${line}`);
  }

  let meta: unknown;
  try {
    meta = readJson(metaPath ?? new URL("META.json", root));
  } catch (error) {
    if (metaPath === undefined && (error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const card = record(meta, "META.json");
  expectText("META.json githubDescription", card.githubDescription, expected);
  if (Object.hasOwn(card, "npmDescription")) expectText("META.json npmDescription", card.npmDescription, expected);
}

export interface TetherPromptEvidence {
  /** Original synthetic Pi prompt used to exercise the real transport. */
  original: string;
  /** Read back from the transport, with any local additions still attached. */
  stagedSystem: string;
  /** Independently expected suffix bytes, including any separating newlines. */
  tetherSuffix?: string;
  moved?: {
    /**
     * Independently expected pieces in original source order, joined with LF.
     * Framing is deliberately discarded syntax (e.g. the docs delimiters),
     * not Pi instructions. The other pieces must match the two wire fields.
     */
    pieces: readonly { kind: "retained" | "moved" | "framing"; text: string }[];
    /** The actual moved block captured at the first user-message boundary. */
    firstMessage: string | undefined;
  };
  /** Independent evidence of client-side assembly, never a value derived from piTether. */
  clientGuidanceSource?: string;
}

/**
 * Check the real adapter-owned system field and moved block byte for byte.
 * Guidance added after that boundary must be backed by separate client evidence;
 * this check does not claim that a closed client exposes its assembled prompt.
 */
export function assertTetherPrompt(root: URL, evidence: TetherPromptEvidence): void {
  const { facts } = packageFacts(root);
  const { original, stagedSystem, moved, tetherSuffix = "", clientGuidanceSource } = evidence;
  if ((facts.prompt === "moved-unchanged") !== (moved !== undefined)) {
    throw new Error("Prompt evidence does not match the declared piTether.prompt mode");
  }
  let retained = original;
  if (moved) {
    const projection = (kind: "retained" | "moved") => moved.pieces
      .filter((piece) => piece.kind === kind).map((piece) => piece.text).join("\n");
    const expected = projection("moved");
    if (!expected || moved.firstMessage !== expected) {
      throw new Error("First user-message block does not preserve the expected moved Pi prompt bytes");
    }
    retained = projection("retained");
    if (moved.pieces.map((piece) => piece.text).join("\n") !== original) {
      throw new Error("Retained and moved pieces with their framing do not reconstruct the original Pi prompt bytes");
    }
  }
  if (facts.additions?.includes("tether-note") !== (tetherSuffix.length > 0)) {
    throw new Error("Tether suffix evidence does not match the declared piTether.additions tether-note fact");
  }
  if (stagedSystem !== retained + tetherSuffix) {
    throw new Error("Staged system prompt bytes differ from the expected Pi text and declared tether instructions");
  }
  if (facts.additions?.includes("client-guidance") !== (clientGuidanceSource !== undefined && clientGuidanceSource.trim() !== "")) {
    throw new Error("Client-side guidance evidence does not match the declared piTether.additions client-guidance fact");
  }
}
