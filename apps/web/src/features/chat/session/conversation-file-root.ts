import { useEffect, useState } from "react";
import type { AgentClient } from "@agent/client";
import { joinProjectAbsolutePath } from "../../../components/markdown/workspace-file-link.js";

// Only used for link labels and resolving absolute paths. All reads still use the
// conversation ID through ProjectRegistry, which owns workspace authorization.
const homes = new WeakMap<AgentClient, Promise<string>>();

export function useConversationFileRoot(client: AgentClient, temporaryId: string | null): string | null {
  const [home, setHome] = useState<string | null>(null);
  const needed = temporaryId !== null;
  useEffect(() => {
    if (!needed) return;
    let active = true;
    let pending = homes.get(client);
    if (!pending) {
      pending = client.getApplicationStorageLocation().then(location => location.activePath);
      homes.set(client, pending);
    }
    void pending.then(path => {
      if (active) setHome(path);
    }, () => {
      if (homes.get(client) === pending) homes.delete(client);
    });
    return () => { active = false; };
  }, [client, needed]);
  return temporaryId === null ? null : joinProjectAbsolutePath(home, `workspaces/${temporaryId}`);
}
