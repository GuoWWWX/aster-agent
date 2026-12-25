import { z } from "zod";
import { applicationName } from "./windows-application-discovery.js";

type OpenSelection =
  | { ok: true; command: { action: "launch"; applicationId: string } }
  | { ok: false; code: "APPLICATION_NOT_FOUND" | "APPLICATION_AMBIGUOUS" };

const candidates = z.array(z.object({
  id: z.uuid(), name: z.string(), shortcut: z.string().optional(),
}));

export function selectApplicationToOpen(name: string, rawCandidates: unknown): OpenSelection {
  const wanted = applicationName(name);
  const matching = candidates.parse(rawCandidates).filter((entry) =>
    [entry.name, entry.shortcut].some((value) => value !== undefined && applicationName(value) === wanted),
  );
  if (matching.length !== 1) {
    return { ok: false, code: matching.length === 0 ? "APPLICATION_NOT_FOUND" : "APPLICATION_AMBIGUOUS" };
  }
  return { ok: true, command: { action: "launch", applicationId: matching[0]!.id } };
}
