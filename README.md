# deepseek-mcp

An [MCP](https://modelcontextprotocol.io) server that spawns a **DeepSeek-backed Claude Code sub-session as a tool**.

Plug it into your upper Claude Code and you get a tool called `deepseek` that, when invoked, launches a fresh `claude` subprocess wired to DeepSeek's [Anthropic-compatible endpoint](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code), runs the prompt with full agentic loop (file edits, tool use, subagents), and returns the result.

Same interaction shape as `codex mcp`: a `deepseek` tool starts a new session, `deepseek-reply` continues an existing one by `session_id`. Multiple calls run in parallel — each spawn is independent.

---

## Install

One line, on any machine that already has `claude` (Claude Code CLI) and Node ≥ 18:

```bash
claude mcp add deepseek -e DEEPSEEK_API_KEY=sk-your-key -- npx -y deepseek-mcp
```

That's it. The next time you launch Claude Code in this project, you'll see two new tools: `mcp__deepseek__deepseek` and `mcp__deepseek__deepseek-reply`.

### Scopes

- Local to this project (default): the command above
- All your projects: add `-s user`
- Shared with the team (committed to `.mcp.json`): add `-s project` — but **don't** put the real key in the `-e` flag; leave the env empty and let each teammate export `DEEPSEEK_API_KEY` in their shell

### Verify it's wired

```bash
claude mcp list           # should show: deepseek
claude mcp get deepseek   # full config
```

Or inside Claude Code: `/mcp` shows status, and the tool picker shows the two tools.

---

## What it actually does

When the upper Claude Code calls `deepseek({prompt: "..."})`:

1. The MCP server `spawn`s a child `claude --print --output-format stream-json --verbose --session-id <uuid>`
2. The child inherits a scrubbed env where the following are overridden to point at DeepSeek:

   | Env var | Value |
   |---|---|
   | `ANTHROPIC_BASE_URL` | `https://api.deepseek.com/anthropic` |
   | `ANTHROPIC_AUTH_TOKEN` | your DeepSeek key |
   | `ANTHROPIC_MODEL` | `deepseek-v4-pro` |
   | `ANTHROPIC_DEFAULT_OPUS_MODEL` | `deepseek-v4-pro` |
   | `ANTHROPIC_DEFAULT_SONNET_MODEL` | `deepseek-v4-pro` |
   | `ANTHROPIC_DEFAULT_HAIKU_MODEL` | `deepseek-v4-flash` |
   | `CLAUDE_CODE_SUBAGENT_MODEL` | `deepseek-v4-flash` |
   | `CLAUDE_CODE_EFFORT_LEVEL` | `max` |

3. Each `stream-json` line from the child is forwarded to the upper CC as an MCP `notifications/message` (so progress is visible live)
4. The final assistant text + `session_id` are returned

`deepseek-reply` does the same but with `--resume <session_id>` instead of `--session-id`.

---

## Tools

### `deepseek`

| Field | Type | Required | Description |
|---|---|---|---|
| `prompt` | string | ✓ | Task / instructions for the sub-session |
| `cwd` | string | | Working directory. Defaults to the MCP server's cwd |
| `api_key` | string | | Per-call override. Falls back to `DEEPSEEK_API_KEY` env |
| `model` | string | | Override primary model (default `deepseek-v4-pro`) |
| `permission_mode` | enum | | `default` / `acceptEdits` / `bypassPermissions` / `plan` |
| `timeout_ms` | integer | | Hard timeout; sub-session is killed on expiry |

Returns: `{ session_id, final_text, exit_code, message_count }`.

### `deepseek-reply`

Same as above, but requires `session_id` instead of generating one. Use the `session_id` returned by a prior `deepseek` call.

---

## API key resolution order

1. `api_key` arg in the tool call
2. `DEEPSEEK_API_KEY` env on the MCP server process
3. `ANTHROPIC_AUTH_TOKEN` env (fallback)

The MCP server explicitly **strips** the upper CC's `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_BASE_URL` / `ANTHROPIC_MODEL` from the child env before injecting the DeepSeek values, so your Anthropic key never leaks to the sub-session.

---

## Local development

```bash
git clone https://github.com/N7Utb/deepseek-mcp.git
cd deepseek-mcp
npm install
npm run build
DEEPSEEK_API_KEY=sk-... node dist/index.js   # smoke run on stdio
```

Then point Claude Code at your local dist:

```bash
claude mcp add deepseek-dev \
  -e DEEPSEEK_API_KEY=sk-... \
  -- node /absolute/path/to/deepseek-mcp/dist/index.js
```

---

## Why?

- You want to keep Claude Code's UX (skills, slash commands, hooks, sub-agents, MCP fan-out) but bill the heavy lifting to a cheaper model
- You want a *sub-agent* on a different model, not a wholesale backend swap — the upper CC still runs on Anthropic, only the delegated task uses DeepSeek
- You want session continuity (multi-turn follow-ups) and parallel sessions out of the box

If you just want to swap CC's backend wholesale, you don't need this — `ANTHROPIC_BASE_URL` env vars alone do that. See [DeepSeek's official Claude Code integration doc](https://api-docs.deepseek.com/quick_start/agent_integrations/claude_code).

---

## License

MIT
