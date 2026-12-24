const SSH_URL_PASSWORD = /(ssh:\/\/[^:@/\s]+):[^@/\s]+@/giu;
const MAX_SSH_RECONNECT_ARGS = 64;
const MAX_SSH_RECONNECT_ARG_CHARS = 4096;

export function stripSshUrlPassword(value: string): string {
  return value.replace(SSH_URL_PASSWORD, "$1@");
}

/** A line break outside quotes starts a second command; inside quotes it is remote script text. */
export function sshCommandContainsLineBreak(command: string): boolean {
  let quote: string | null = null;
  for (const character of command.trim()) {
    if (quote !== null) {
      if (character === quote) quote = null;
    } else if (character === "\"" || character === "'") {
      quote = character;
    } else if (character === "\r" || character === "\n") {
      return true;
    }
  }
  return false;
}

export function sanitizeSshReconnectArgs(tokens: readonly string[]): string[] | null {
  if (tokens.length < 2 || tokens.length > MAX_SSH_RECONNECT_ARGS) return null;
  if (!/^ssh(?:\.exe)?$/iu.test(tokens[0] ?? "")) return null;
  const args: string[] = [];
  for (const token of tokens) {
    if (token.length === 0 || token.length > MAX_SSH_RECONNECT_ARG_CHARS || /[\r\n\0]/u.test(token)) {
      return null;
    }
    const sanitized = stripSshUrlPassword(token);
    if (sanitized.length === 0 || sanitized.length > MAX_SSH_RECONNECT_ARG_CHARS) return null;
    args.push(sanitized);
  }
  return args;
}

export function parseSshInvocation(command: string): {
  interactive: boolean;
  target: string;
} | null {
  const tokens = tokenizeShellCommand(command.trim());
  if (tokens.length < 2 || !/^ssh(?:\.exe)?$/iu.test(tokens[0] ?? "")) return null;
  const optionsWithValues = new Set([
    "-b", "-c", "-D", "-E", "-F", "-I", "-i", "-J", "-L", "-l", "-m",
    "-O", "-o", "-p", "-Q", "-R", "-S", "-W", "-w",
  ]);
  let destinationIndex = 1;
  while (destinationIndex < tokens.length) {
    const token = tokens[destinationIndex] ?? "";
    if (token === "--") {
      destinationIndex += 1;
      break;
    }
    if (!token.startsWith("-") || token === "-") break;
    destinationIndex += optionsWithValues.has(token) ? 2 : 1;
  }
  const target = tokens[destinationIndex];
  if (target === undefined) return null;
  return {
    interactive: destinationIndex === tokens.length - 1,
    target,
  };
}

export function tokenizeShellCommand(command: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "\"" | "'" | null = null;
  for (const character of command) {
    if (quote !== null) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
      continue;
    }
    if (/\s/u.test(character)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += character;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}
