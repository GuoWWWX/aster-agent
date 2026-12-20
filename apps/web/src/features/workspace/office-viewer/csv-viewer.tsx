import { useMemo } from "react";
import { parse } from "csv-parse/browser/esm/sync";
import type { FileViewerExtensionProps } from "@/shared/extensions/types.js";

export default function CsvViewer({ content, truncated }: FileViewerExtensionProps) {
  const rows = useMemo(() => {
    if (content === null) return null;
    try {
      return parse(content, { bom: true, relax_column_count: true, to: 201, max_record_size: 256_000 });
    } catch { return null; }
  }, [content]);
  if (!rows) return <p role="alert" className="p-4">无法解析此 CSV，请切到源文件检查编码、引号或行长度。</p>;
  if (!rows.length) return <p className="p-4">空表格</p>;
  const limited = truncated || rows.length > 200 || rows.some(row => row.length > 60);
  return <div className="min-h-0 flex-1 overflow-auto text-sm">
    {limited && <p className="px-3 py-2 text-[var(--app-muted-foreground)]">预览最多显示前 200 行、60 列，完整数据请查看源文件。</p>}
    <table className="w-full border-collapse text-left" aria-label="CSV 表格">
      <tbody>{rows.slice(0, 200).map((row, i) => <tr key={i} className="even:bg-[var(--app-panel-subtle)]">
        <th className="sticky left-0 w-10 bg-[var(--app-panel)] px-2 text-right font-normal text-[var(--app-muted-foreground)]" scope="row">{i + 1}</th>
        {row.slice(0, 60).map((value, j) => <td key={j} className="max-w-80 truncate border border-[var(--app-border)] px-3 py-1.5" title={value}>{value}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}
