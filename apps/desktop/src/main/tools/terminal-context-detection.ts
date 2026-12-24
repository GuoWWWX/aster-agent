export type TerminalContext =
  | { kind: "local" }
  | { kind: "ssh_connecting" | "ssh_connected" | "ssh_disconnected"; target: string };

/** `anchor` is the directory on the line above, for two-line prompts whose last line is only a glyph. */
export type LocalPrompt = { line: string; anchor: string | null };

export type TerminalContextState = {
  context: TerminalContext;
  inspectionTail: string;
  /** Local shell prompt seen just before ssh started; seeing it again means SSH is gone. */
  localPrompt: LocalPrompt | null;
  pendingSshExit: boolean;
};

const PROMPT_END = /[#$>%❯➜λ»⟫]\s*$/u;

// Once connected, only lines printed by the SSH client itself end the session. Remote
// commands can print "Permission denied" or "Connection refused" without dropping it.
const CONNECTED_DISCONNECT = /(?:^|[\r\n])(?:(?:Shared )?Connection to \S{1,512} closed(?:\.| by remote host\.)[ \t]*(?=[\r\n]|$)|client_loop:|Connection (?:closed|reset) by \S{1,512} port \d+|Read from remote host [^\r\n]{1,512}?: |Timeout, server [^\r\n]{1,512}? not responding|packet_write_wait: )/giu;

const CONNECTING_DISCONNECT = /(?:client_loop:\s*send disconnect|connection (?:closed|reset|refused|timed out)|connection to [^\r\n]{1,512}? (?:closed|reset|refused|timed out)|could not resolve hostname|host key verification failed|permission denied|ssh:\s*connect to host)/giu;

/** Only prompts that carry a path, user@host or a directory are specific enough to tell local from remote. */
export function captureLocalPrompt(tail: string): LocalPrompt | null {
  const [previous, line] = lastLines(tail);
  if (/[A-Za-z]:[\\/]|@/u.test(line)) return PROMPT_END.test(line) ? { line, anchor: null } : null;
  const anchor = previous.split(/\s+/u).find(word => /[\p{L}\p{N}]/u.test(word));
  return line.length > 0 && line.length <= 3 && anchor !== undefined && anchor.length >= 3
    ? { line, anchor }
    : null;
}

export function updateTerminalContextFromOutput(terminal: TerminalContextState, output: string): void {
  if (output.length === 0) return;
  // A native PTY can split "Connection to host closed." across output events.
  const delta = stripTerminalControlSequences(output);
  if (delta.length === 0) return;
  const tailLength = terminal.inspectionTail.length;
  const plainOutput = terminal.inspectionTail + delta;
  terminal.inspectionTail = plainOutput.slice(-1024);
  if (terminal.context.kind === "local") return;
  const target = terminal.context.target;
  if (
    terminal.context.kind === "ssh_connecting"
    && (isSensitiveTerminalPrompt(plainOutput) || /yes\/no\]\?\s*$/iu.test(plainOutput))
  ) return;

  const pattern = terminal.context.kind === "ssh_connected" ? CONNECTED_DISCONNECT : CONNECTING_DISCONNECT;
  if ([...plainOutput.matchAll(pattern)].some(match => match.index + match[0].length > tailLength)) {
    leaveSsh(terminal, target);
    return;
  }

  const hasNewText = plainOutput.trimEnd().length > tailLength;
  const [previous, line] = lastLines(plainOutput);
  const local = terminal.localPrompt;
  if (hasNewText && local !== null && line === local.line
    && (local.anchor === null || previous.includes(local.anchor))) {
    leaveSsh(terminal, target);
    return;
  }
  if (!hasNewText || !PROMPT_END.test(line)) return;
  if (terminal.context.kind === "ssh_connecting") terminal.context = { kind: "ssh_connected", target };
  // A prompt that is not the local one after `exit` means an inner shell (sudo -i) was left.
  else if (terminal.context.kind === "ssh_connected") terminal.pendingSshExit = false;
}

export function isSensitiveTerminalPrompt(value: string): boolean {
  return /(?:password(?:\s+for\s+[^:\r\n]+)?|passphrase(?:\s+for\s+[^:\r\n]+)?|verification\s*code|(?:enter\s+)?(?:pin|otp|one[- ]time (?:code|password))|密码|口令|验证码)\s*[:：]\s*$/iu.test(value.trimEnd());
}

/** A requested exit returns to local; anything else is an unexpected disconnect. */
function leaveSsh(terminal: TerminalContextState, target: string): void {
  const requested = terminal.context.kind === "ssh_connected" && terminal.pendingSshExit;
  terminal.pendingSshExit = false;
  terminal.context = requested ? { kind: "local" } : { kind: "ssh_disconnected", target };
}

/** The last two non-blank lines, oldest first. */
function lastLines(value: string): [string, string] {
  const lines = value.split(/[\r\n]+/u).map(line => line.trim()).filter(line => line.length > 0);
  return [lines.at(-2) ?? "", lines.at(-1) ?? ""];
}

function stripTerminalControlSequences(value: string): string {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;
    if (code === 27) {
      const introducer = value.codePointAt(index + 1);
      if (introducer === 91) {
        index += 2;
        while (index < value.length) {
          const sequenceCode = value.codePointAt(index) ?? 0;
          if (sequenceCode >= 64 && sequenceCode <= 126) {
            // ConPTY often moves the cursor instead of emitting a newline.
            if (sequenceCode === 72 || sequenceCode === 102) result += "\n";
            break;
          }
          index += 1;
        }
      } else if (introducer === 93) {
        index += 2;
        while (index < value.length) {
          const sequenceCode = value.codePointAt(index) ?? 0;
          if (sequenceCode === 7) break;
          if (sequenceCode === 27 && value.codePointAt(index + 1) === 92) {
            index += 1;
            break;
          }
          index += 1;
        }
      }
      continue;
    }
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) continue;
    result += value[index] ?? "";
  }
  return result;
}
