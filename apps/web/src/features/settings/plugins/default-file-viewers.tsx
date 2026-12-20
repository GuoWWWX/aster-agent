import { useExtensionSnapshot } from "@/shared/extensions/index.js";
import { DOCUMENT_SUFFIXES, HOST_VIEWER, resolveFileViewerForSnapshot } from "@/shared/extensions/extension-registry.js";
import { useApplicationSettingsStore } from "../../../stores/application-settings-store.js";

const labels: Record<string, string> = {
  ".docx": "Word", ".xlsx": "Excel", ".pptx": "PowerPoint", ".csv": "CSV", ".pdf": "PDF",
};

export function DefaultFileViewers() {
  const snapshot = useExtensionSnapshot();
  const defaults = useApplicationSettingsStore(state => state.fileViewerDefaults);
  const setDefault = useApplicationSettingsStore(state => state.setFileViewerDefault);
  const viewers = snapshot.extensions.flatMap(plugin => (plugin.fileViewers ?? []).map(viewer => ({ viewer, plugin })));
  const suffixes = new Set([...DOCUMENT_SUFFIXES, ...viewers.flatMap(({ viewer }) => viewer.extensions), ...Object.keys(defaults)]);
  return <section className="settings-general-category">
    <h3>文件查看器</h3>
    <p className="text-sm text-[var(--app-muted-foreground)]">按文件类型选择右侧预览方式。选择第三方查看器后，该插件会收到所打开文件的内容。此设置不改变 AI 工具和写入权限。</p>
    <div className="settings-general-card">
      {[...suffixes].map(suffix => {
        const options = viewers.filter(({ viewer }) => viewer.extensions.includes(suffix));
        const selected = defaults[suffix] ?? "";
        const missing = !!selected && selected !== HOST_VIEWER && !options.some(({ viewer }) => viewer.id === selected);
        const automatic = resolveFileViewerForSnapshot(snapshot, "file" + suffix);
        const label = labels[suffix] ?? suffix.slice(1).toUpperCase();
        return <article key={suffix} className="settings-general-row flex-wrap">
          <div>
            <h4>{label} <span className="font-normal text-[var(--app-muted-foreground)]">{suffix}</span></h4>
            {missing && <p>原插件不可用，已临时回退到内置方式。</p>}
          </div>
          <select aria-label={label + " 默认查看器"} className="max-w-full rounded-md border border-[var(--app-border)] bg-[var(--app-panel)] px-2 py-1.5 text-sm"
            value={selected} onChange={event => setDefault(suffix, event.target.value)}>
            <option value="">自动 · {automatic?.title ?? "系统默认"}</option>
            {missing && <option disabled value={selected}>原查看器不可用</option>}
            {suffix === ".csv" && <option value={HOST_VIEWER}>内置文本编辑器</option>}
            {options.map(({ plugin, viewer }) => <option key={viewer.id} value={viewer.id}>
              {viewer.title} · {plugin.trustTier === "builtin" ? "内置" : plugin.name}
            </option>)}
          </select>
        </article>;
      })}
    </div>
  </section>;
}
