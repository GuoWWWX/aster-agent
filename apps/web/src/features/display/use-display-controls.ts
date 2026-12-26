import { useEffect, useState } from "react";
import type { AgentClient } from "@agent/client";
import type { ComputerUseConfiguration, ComputerUseStatus } from "@agent/protocol";
import { useVisiblePanel } from "../../shared/ui/use-visible-panel.js";
import { disconnectDisplay, refreshDisplay } from "./use-display-frame.js";

type Action = "connect" | "disconnect" | "return";
const errors = { connect: "连接副屏失败", disconnect: "断开副屏失败", return: "拉回窗口失败" };

export function useDisplayControls(client: AgentClient, connected: boolean) {
  const visible = useVisiblePanel(true);
  const [config, setConfig] = useState<ComputerUseConfiguration | null>();
  const [status, setStatus] = useState<ComputerUseStatus>();
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!visible || busy) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void client.getComputerUseConfiguration().then(value => {
      if (current) setConfig(value);
    }).catch(() => { if (current) setConfig(null); });
    const update = async () => {
      if (!current || document.hidden) return;
      const value = await client.getComputerUseStatus().catch(() => undefined);
      if (!current || document.hidden) return;
      setStatus(value);
      timer = setTimeout(() => void update(), 3000);
    };
    void update();
    return () => { current = false; clearTimeout(timer); };
  }, [client, visible, connected, busy]);

  const perform = async (action: Action) => {
    if (busy || !visible) return;
    setBusy(action);
    setError("");
    try {
      if (action === "disconnect") {
        await disconnectDisplay(client);
        setStatus(undefined);
      } else if (action === "connect") {
        const next = await client.startComputerUse();
        setStatus(next);
        if (next.virtualDisplay?.active) refreshDisplay(client);
        else setError("副屏未连接，请检查电脑控制设置。");
      } else {
        setStatus(await client.returnComputerUseWindows());
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : errors[action]);
    } finally { setBusy(null); }
  };
  return { config, status, busy, error, perform };
}
