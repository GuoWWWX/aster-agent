export const MAX_COMMAND_TIMEOUT_MS = 30 * 60_000;
export const MAX_SERVICE_NAME_LENGTH = 120;

export function defaultServiceName(command: string): string {
  const firstLine = command.split(/\r?\n/, 1)[0]?.replace(/\s+/g, " ").trim() ?? "Background command";
  return firstLine.length <= MAX_SERVICE_NAME_LENGTH
    ? firstLine
    : `${firstLine.slice(0, MAX_SERVICE_NAME_LENGTH - 3)}...`;
}
