import { spawn } from "node:child_process";
import { buildDeepseekEnv, type DeepseekEnvOptions } from "./env.js";

export interface RunOptions {
  prompt: string;
  /** Set a fixed session id for a fresh session. Mutually exclusive with `resume`. */
  sessionId?: string;
  /** Resume an existing claude session by id. */
  resume?: string;
  cwd?: string;
  apiKey?: string;
  model?: string;
  /** "acceptEdits" | "bypassPermissions" | "default" | "plan". Forwarded to `claude --permission-mode`. */
  permissionMode?: string;
  /** Called for each stream-json line emitted by the sub-claude. */
  onStreamMessage?: (raw: string, parsed: unknown) => void;
  /** Soft-cap timeout in ms. */
  timeoutMs?: number;
  /** Claude binary path. Defaults to `claude` on PATH. */
  claudeBin?: string;
}

export interface RunResult {
  finalText: string;
  sessionId: string;
  exitCode: number;
  rawMessages: unknown[];
}

interface StreamMessage {
  type?: string;
  subtype?: string;
  session_id?: string;
  result?: string;
  message?: {
    content?: Array<{ type?: string; text?: string }>;
  };
}

export function runClaudeDeepseek(opts: RunOptions): Promise<RunResult> {
  const envOpts: DeepseekEnvOptions = {
    apiKey: opts.apiKey,
    primaryModel: opts.model,
  };
  const env = buildDeepseekEnv(envOpts);

  const args = ["--print", "--output-format", "stream-json", "--verbose"];
  if (opts.resume) {
    args.push("--resume", opts.resume);
  } else if (opts.sessionId) {
    args.push("--session-id", opts.sessionId);
  }
  if (opts.permissionMode) {
    args.push("--permission-mode", opts.permissionMode);
  }
  args.push(opts.prompt);

  const bin = opts.claudeBin ?? process.env.DEEPSEEK_MCP_CLAUDE_BIN ?? "claude";

  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: opts.cwd ?? process.cwd(),
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const rawMessages: unknown[] = [];
    let finalText = "";
    let resolvedSessionId = opts.sessionId ?? opts.resume ?? "";
    let stdoutBuf = "";
    let stderrBuf = "";

    const timer = opts.timeoutMs
      ? setTimeout(() => {
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 2000).unref();
        }, opts.timeoutMs)
      : undefined;

    child.stdout!.setEncoding("utf8");
    child.stdout!.on("data", (chunk: string) => {
      stdoutBuf += chunk;
      let nl: number;
      while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
        const line = stdoutBuf.slice(0, nl);
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line.trim()) continue;
        let parsed: StreamMessage | null = null;
        try {
          parsed = JSON.parse(line) as StreamMessage;
        } catch {
          // Non-JSON line; surface via callback but skip parsing.
          opts.onStreamMessage?.(line, null);
          continue;
        }
        rawMessages.push(parsed);
        if (parsed.session_id) resolvedSessionId = parsed.session_id;
        if (parsed.type === "assistant" && Array.isArray(parsed.message?.content)) {
          for (const block of parsed.message!.content!) {
            if (block.type === "text" && typeof block.text === "string") {
              finalText += block.text;
            }
          }
        }
        if (parsed.type === "result" && typeof parsed.result === "string") {
          finalText = parsed.result;
        }
        opts.onStreamMessage?.(line, parsed);
      }
    });

    child.stderr!.setEncoding("utf8");
    child.stderr!.on("data", (chunk: string) => {
      stderrBuf += chunk;
    });

    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });

    child.on("exit", (code) => {
      if (timer) clearTimeout(timer);
      const exitCode = code ?? -1;
      if (exitCode === 0) {
        resolve({ finalText, sessionId: resolvedSessionId, exitCode, rawMessages });
      } else {
        const err = new Error(
          `claude exited with code ${exitCode}${stderrBuf ? `: ${stderrBuf.trim()}` : ""}`
        );
        (err as Error & { stderr?: string; exitCode?: number }).stderr = stderrBuf;
        (err as Error & { stderr?: string; exitCode?: number }).exitCode = exitCode;
        reject(err);
      }
    });
  });
}
