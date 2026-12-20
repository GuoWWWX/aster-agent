import type { ProjectRegistry } from "@agent/core";
import type { ReadProjectFileInput } from "@agent/protocol";
import { parse } from "csv-parse/sync";
import { getDocumentProxy } from "unpdf";
import { readViewerDocument } from "./viewer-document.js";

export async function readCsv(projects: ProjectRegistry, input: ReadProjectFileInput & { maxRows?: number }) {
  const file = await projects.readFile({ projectId: input.projectId, path: input.path });
  if (file.isBinary || file.content === null) throw new Error("请提供 UTF-8 文本格式的 CSV 文件。");
  const limit = Math.min(input.maxRows ?? 200, 500);
  const parsed = parse(file.content, {
    bom: true, relax_column_count: true, to: limit + 1, max_record_size: 256_000,
  });
  const rows: string[][] = [];
  let remaining = 24_000;
  for (const row of parsed.slice(0, limit)) {
    remaining -= JSON.stringify(row).length;
    if (remaining < 0) break;
    rows.push(row);
  }
  return { format: "csv" as const, path: input.path, rows, truncated: file.truncated || rows.length < parsed.length };
}

export async function readPdf(projects: ProjectRegistry, input: ReadProjectFileInput & { startPage?: number }) {
  const document = await getDocumentProxy(await readViewerDocument(projects, input));
  try {
    const first = input.startPage ?? 1;
    if (first < 1 || first > document.numPages) throw new Error("PDF 页码超出范围。");
    const pages = [];
    for (let number = first; number <= Math.min(first + 4, document.numPages); number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").trim();
      pages.push({ number, text: text.slice(0, 4800), truncated: text.length > 4800 });
      page.cleanup();
    }
    return { format: "pdf" as const, path: input.path, pageCount: document.numPages, pages };
  } finally {
    await document.loadingTask.destroy();
  }
}
