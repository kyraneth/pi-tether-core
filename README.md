# pi-tether-core

Build a [Pi](https://pi.dev) extension that connects to an official coding client. This library handles the parts clients have in common, from checking whether a conversation can continue to returning tool results. If you just want to use a model in Pi, install [a tether](#used-by) instead. Core registers no extension of its own.

## What it provides

Your extension chooses how to launch the client, sign in and translate its events. Import the parts of core you need by subpath. There is no root export.

Use Node.js 22.12 or later on the 22 line, or Node.js 24 or later, with `@earendil-works/pi-ai` as a peer. The exports are TypeScript source.

```sh
npm install pi-tether-core
```

For example, save a checkpoint after the client accepts a conversation. Before sending just the next message, check that Pi still has the same history up to that point:

```ts
import { matchesPrefix, projectionHash } from "pi-tether-core/request";

const seen = [{ role: "user", content: "Hello" }];
const checkpoint = { length: seen.length, hash: projectionHash(seen) };
const next = [...seen, { role: "assistant", content: "Hi" }];
const sameHistory = matchesPrefix(next, checkpoint, projectionHash); // true
```

## Subpath exports

| After `pi-tether-core/` | Use it to |
| --- | --- |
| `pi-context` | Read the current prompt, tools and messages from either Pi context format. |
| `system-prompt` | Check whether the client supports replacing, appending or omitting instructions. |
| `description` | Derive adapter descriptions and check their documentation and prompt handling. |
| `request` | Compare request settings and check history prefixes. |
| `mcp/bridge` | Expose tools over the Model Context Protocol (MCP). Return a result only after Pi has saved it, and track what the client confirmed. |
| `runtime` | Create and clean up private temporary directories for files and sockets. |
| `security` | Reject non-strings and mismatched byte lengths, then compare secrets in constant time. |
| `socket-transport` | Handle one newline-delimited call per socket connection. |
| `lifecycle` | Detect work that finished after its owner invalidated it. |
| `register` | Register a stream handler for Pi’s legacy API dispatch, separately from the model list. |
| `pi-stream` | Close a Pi stream with an error or cancellation. |
| `metadata-ledger` | Queue ordered, best-effort JSON lines. Filter out sensitive data before passing it in. |
| `usage` | Record token counts, costs and their sources in Pi’s journal and optionally in flattrace-pi. |

For usage reporting, call `registerTetherUsage(pi, providerId)` once in the extension factory and `applyTetherUsage(message, evidence)` when finishing an assistant message. Use `null` for unknown counters. Read `usage.transport.totalTokens` for spend, not `usage.totalTokens`, which can represent context size. For individual client steps, call `captureStepRecorder()` on the object returned by `registerTetherUsage` when a request starts. Don’t add step counts to the turn total.

See [Technical details](https://github.com/kyraneth/pi-tether-core/blob/main/docs/DETAILS.md) for examples of the MCP bridge, prompt selection, and request checks.

## Used by

- [pi-claude-tether](https://github.com/kyraneth/pi-claude-tether) — use your Claude subscription in Pi through the official Claude Code CLI.
- [pi-muse-tether](https://github.com/kyraneth/pi-muse-tether) — use your Muse Code subscription in Pi through the official Muse Code client.
- [pi-mistral-vibe-tether](https://github.com/kyraneth/pi-mistral-vibe-tether) — use your Mistral Vibe subscription in Pi through the official Vibe CLI.
- [pi-agy-tether](https://github.com/kyraneth/pi-agy-tether) — use your Google Antigravity subscription in Pi through the official `agy` ACP server.

Related but independent: [pi-refuseless](https://github.com/kyraneth/pi-refuseless) (`pi-refuseless-tether`) is a native Refuseless API provider and does not depend on core.

## Versions

**0.1.4** helps tether authors keep package descriptions, README taglines and release cards consistent with how their adapters handle Pi's prompt, tools and history. [Changelog](https://github.com/kyraneth/pi-tether-core/blob/main/CHANGELOG.md) · [Releases](https://github.com/kyraneth/pi-tether-core/releases)

## License

[MIT](https://github.com/kyraneth/pi-tether-core/blob/main/LICENSE)
