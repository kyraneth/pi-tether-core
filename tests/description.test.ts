import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { assertTetherDescription, assertTetherPrompt, deriveTetherDescription, type PiTetherFacts } from "../src/description.ts";

const facts = {
  prompt: "exact",
  tools: "pi",
  history: "pi",
  client: "official Claude Code CLI",
  subscription: "Claude",
} as const satisfies PiTetherFacts;

const description = "Use your Claude subscription in Pi through the official Claude Code CLI; Pi runs your tools and keeps your history, with Pi's exact system prompt.";
const tagline = description.replace(" in Pi through ", " in [Pi](https://pi.dev) through ");
const readme = `# Claude tether

${tagline}

## How it works

- **Client:** Uses the official Claude Code CLI.
- **Access:** Uses your Claude subscription.
- **System prompt:** Preserves Pi's system prompt text byte for byte.
- **Tools:** Pi runs your tools.
- **History:** Pi keeps your conversation history.

## Install

Install the tether.
`;

function fixture(run: (root: URL) => void, overrides: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "tether-description-test-"));
  const root = pathToFileURL(`${dir}/`);
  try {
    for (const [file, text] of Object.entries({
      "package.json": JSON.stringify({ piTether: facts, description }),
      "README.md": readme,
      ...overrides,
    })) writeFileSync(new URL(file, root), text);
    run(root);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("deriveTetherDescription", () => {
  it("keeps one sentence shape across prompt modes, workspace and access", () => {
    expect(deriveTetherDescription(facts)).toBe(description);
    expect(deriveTetherDescription({ ...facts, prompt: "moved-unchanged", workspace: "empty-temp" })).toBe(
      "Use your Claude subscription in Pi through the official Claude Code CLI in an empty temporary workspace; Pi runs your tools and keeps your history, with two parts of Pi's system prompt moved unchanged into the first user message.",
    );
    expect(deriveTetherDescription({ ...facts, subscription: null, apiKeyIssuer: "Example", client: "Example API" })).toBe(
      "Use your Example API key in Pi through the Example API; Pi runs your tools and keeps your history, with Pi's exact system prompt.",
    );
    const added = "Use your Claude subscription in Pi through the official Claude Code CLI; Pi runs your tools and keeps your history, with Pi's system prompt preserved, plus the client's own guidance and tether instructions.";
    expect(deriveTetherDescription({ ...facts, additions: ["tether-note", "client-guidance"] })).toBe(added);
    expect(deriveTetherDescription({ ...facts, additions: ["client-guidance", "tether-note"] })).toBe(added);
  });

  it.each([
    [null, "package.json piTether"],
    [{ ...facts, prompt: "typo" }, "piTether.prompt"],
    [{ ...facts, tools: "vendor" }, "piTether.tools"],
    [{ ...facts, history: "vendor" }, "piTether.history"],
    [{ ...facts, client: "bad\nname" }, "piTether.client"],
    [{ ...facts, subscription: "" }, "piTether.subscription"],
    [{ ...facts, workspace: "project" }, "piTether.workspace"],
    [{ ...facts, typo: "pi" }, "Unknown piTether fact"],
    [{ ...facts, subscription: undefined }, "piTether.subscription"],
    [{ ...facts, subscription: null }, "piTether.apiKeyIssuer"],
    [{ ...facts, additions: ["client-guidance", "client-guidance"] }, "piTether.additions"],
    [{ ...facts, additions: ["other"] }, "piTether.additions"],
  ])("rejects malformed or unsupported facts (%j)", (value, label) => {
    expect(() => deriveTetherDescription(value)).toThrow(label);
  });
});

describe("assertTetherDescription", () => {
  it("passes with or without a matching release card, including a card outside the default name", () => {
    fixture((root) => {
      assertTetherDescription(root);
      assertTetherDescription(root, new URL("release-card.json", root));
    }, {
      "README.md": readme.replaceAll("\n", "\r\n"),
      "release-card.json": JSON.stringify({ githubDescription: description, npmDescription: description }),
    });
  });

  it("fails on the shipped Claude description even with facts and README corrected", () => {
    fixture((root) => expect(() => assertTetherDescription(root)).toThrow("package.json description"), {
      "package.json": JSON.stringify({
        piTether: facts,
        description: "Use your Claude subscription in Pi through the official Claude Code CLI while Pi runs your tools.",
      }),
    });
  });

  it("fails when the README tagline drifts", () => {
    fixture((root) => expect(() => assertTetherDescription(root)).toThrow("README.md tagline"), {
      "README.md": readme.replace(tagline, description),
    });
  });

  it.each(["githubDescription", "npmDescription"])("fails when META.json %s drifts", (field) => {
    fixture((root) => expect(() => assertTetherDescription(root)).toThrow(`META.json ${field}`), {
      "META.json": JSON.stringify({ githubDescription: description, npmDescription: description, [field]: "An old description." }),
    });
  });

  it("does not silently skip an explicitly supplied missing card", () => {
    fixture((root) => expect(() => assertTetherDescription(root, new URL("missing.json", root))).toThrow(/ENOENT/));
  });

  it.each(readme.split("\n").filter((line) => line.startsWith("- **")))("requires its own visible statement for %s", (line) => {
    fixture((root) => expect(() => assertTetherDescription(root)).toThrow("README.md is missing a statement"), {
      "README.md": readme.replace(`${line}\n`, "") + `\n<!--\n${line}\n-->\n`,
    });
  });

  it("requires a separate README statement for each declared addition", () => {
    const piTether = { ...facts, additions: ["client-guidance", "tether-note"] };
    const next = deriveTetherDescription(piTether);
    fixture((root) => expect(() => assertTetherDescription(root)).toThrow("Client guidance"), {
      "package.json": JSON.stringify({ piTether, description: next }),
      "README.md": readme.replace(tagline, next.replace(" in Pi through ", " in [Pi](https://pi.dev) through ")),
    });
  });

  it("rejects a contradictory fact in the lead list", () => {
    fixture((root) => expect(() => assertTetherDescription(root)).toThrow("README.md has an unexpected statement"), {
      "README.md": readme.replace("\n\n## Install", "\n- **History:** The vendor keeps your conversation history.\n\n## Install"),
    });
  });
});

describe("assertTetherPrompt", () => {
  const original = "Pi's café instructions.  \n";
  const tetherSuffix = "\n\nTether note.";

  it("checks unchanged bytes and detects undeclared instructions", () => {
    fixture((root) => {
      assertTetherPrompt(root, { original, stagedSystem: original });
      for (const stagedSystem of [original.trimEnd(), original + tetherSuffix]) {
        expect(() => assertTetherPrompt(root, { original, stagedSystem })).toThrow("Staged system prompt bytes differ");
      }
      expect(() => assertTetherPrompt(root, { original, stagedSystem: original, clientGuidanceSource: "observed by the vendor review" })).toThrow("client-guidance fact");
    });
  });

  it("checks both declared additions independently and fails when one disappears", () => {
    const piTether = { ...facts, additions: ["tether-note", "client-guidance"] };
    fixture((root) => {
      const evidence = { original, stagedSystem: original + tetherSuffix, tetherSuffix, clientGuidanceSource: "observed by the vendor review" };
      assertTetherPrompt(root, evidence);
      expect(() => assertTetherPrompt(root, { ...evidence, stagedSystem: original })).toThrow("Staged system prompt bytes differ");
      expect(() => assertTetherPrompt(root, { ...evidence, clientGuidanceSource: undefined })).toThrow("client-guidance fact");
    }, { "package.json": JSON.stringify({ piTether }) });
  });

  it("checks both wire fields and requires the pieces to reconstruct the original", () => {
    const moved = {
      pieces: [
        { kind: "moved", text: "Moved Pi text. " },
        { kind: "retained", text: "Keep café.  " },
        { kind: "framing", text: "<docs>" },
        { kind: "moved", text: "Docs." },
        { kind: "framing", text: "</docs>" },
      ] as const,
      firstMessage: "Moved Pi text. \nDocs.",
    };
    const evidence = { original: "Moved Pi text. \nKeep café.  \n<docs>\nDocs.\n</docs>", stagedSystem: "Keep café.  ", moved };
    fixture((root) => {
      assertTetherPrompt(root, evidence);
      expect(() => assertTetherPrompt(root, { ...evidence, moved: { ...moved, firstMessage: "Moved Pi text.\nDocs." } })).toThrow("First user-message block");
      expect(() => assertTetherPrompt(root, { ...evidence, stagedSystem: evidence.original })).toThrow("Staged system prompt bytes differ");
      // Both observed fields still match the layout. They silently lost this line.
      const original = evidence.original.replace("Keep café.  ", "Keep café.  \nDo not drop this instruction.");
      expect(() => assertTetherPrompt(root, { ...evidence, original })).toThrow("do not reconstruct the original Pi prompt bytes");
      // Both fields still match if the two parts change places in the source.
      expect(() => assertTetherPrompt(root, { ...evidence, original: "Keep café.  \nMoved Pi text. \n<docs>\nDocs.\n</docs>" })).toThrow("do not reconstruct the original Pi prompt bytes");
    }, { "package.json": JSON.stringify({ piTether: { ...facts, prompt: "moved-unchanged" } }) });
  });
});
