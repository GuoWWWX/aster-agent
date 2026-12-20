import { useEffect, useMemo, useState } from "react";
import type { AgentClient } from "@agent/client";
import { BINARY_DOCUMENT } from "./extension-registry.js";
import { PluginExtensionFrame } from "./plugin-extension-frame.js";
import type { FileViewerExtensionProps } from "./types.js";

type Props = FileViewerExtensionProps & { agentClient: AgentClient; pluginId: string; entry: string; title: string };

export function PluginFileViewer({ agentClient, content, contentRevision, entry, filePath, isDark, pluginId, projectId, title, truncated }: Props) {
  const binary = BINARY_DOCUMENT.test(filePath);
  const key = JSON.stringify([pluginId, entry, projectId, filePath, binary ? contentRevision : null]);
  const [loaded, setLoaded] = useState<{ key: string; bytes?: Uint8Array; error?: string }>();
  useEffect(() => {
    if (!binary || !projectId) return;
    let cancelled = false;
    void agentClient.readProjectDocumentBytes({ projectId, path: filePath }).then(
      bytes => { if (!cancelled) setLoaded({ key, bytes }); },
      () => { if (!cancelled) setLoaded({ key, error: "无法读取文档，请刷新或切回内置查看器。" }); },
    );
    return () => { cancelled = true; };
  }, [agentClient, binary, filePath, key, projectId]);
  const current = loaded?.key === key ? loaded : null;
  const payload = useMemo(() => ({
    content: binary ? null : content, filePath, isDark: isDark ?? false, projectId: projectId ?? null,
    readOnly: true, truncated: !binary && !!truncated, ...(current?.bytes ? { bytes: current.bytes } : {}),
  }), [binary, content, current, filePath, isDark, projectId, truncated]);
  if (binary && !current?.bytes) return <p role="status" className="p-4">{!projectId ? "缺少工作区" : current?.error ?? "正在读取文档…"}</p>;
  return <PluginExtensionFrame key={key} agentClient={agentClient} entryPath={entry} kind="file-viewer"
    payload={payload} pluginId={pluginId} title={title} />;
}
