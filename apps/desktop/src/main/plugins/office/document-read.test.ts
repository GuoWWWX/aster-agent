import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ProjectRegistry } from "@agent/core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { OfficeDocumentService } from "./office-document-service.js";
import { officePathSchema, officePreviewPagesArgumentsSchema, officeReadArgumentsSchema } from "./office-types.js";
import { readViewerDocument } from "./viewer-document.js";

const registry = new ProjectRegistry();
const service = new OfficeDocumentService(registry);
let root: string;
let projectId: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "aster-read-document-"));
  projectId = (await registry.registerDirectory(root)).id;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("reads CSV records with BOM, multiline fields and quotes, limiting the number of rows", async () => {
  await writeFile(path.join(root, "a.csv"), '\uFEFF1,"a,b"\r\n2,"line\nbreak"\r\n3,end');
  const args = officeReadArgumentsSchema.parse({ path: "a.csv", maxRows: 2 });
  expect(await service.readDocument({ projectId, path: args.path, maxRows: args.maxRows })).toMatchObject({
    format: "csv", rows: [["1", "a,b"], ["2", "line\nbreak"]], truncated: true,
  });
});

it("reads PDF text and rejects out-of-range requests", async () => {
  const stream = "BT /F1 12 Tf 25 80 Td (Aster PDF) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 120] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  let xref = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((value, i) => {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += (i + 1) + " 0 obj\n" + value + "\nendobj\n";
  });
  pdf += xref + "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + pdf.length + "\n%%EOF";
  await writeFile(path.join(root, "sample.PDF"), pdf);
  const file = { projectId, path: "sample.PDF" };
  expect(await service.readDocument(file)).toMatchObject({ format: "pdf", pageCount: 1, pages: [{ number: 1, text: "Aster PDF" }] });
  await expect(service.readDocument({ ...file, startPage: 2 })).rejects.toThrow("页码");
}, 15000);

it("keeps PDF/CSV out of writable Office paths and rejects unsupported or escaping paths", async () => {
  for (const name of ["a.pdf", "a.csv"]) {
    expect(officeReadArgumentsSchema.safeParse({ path: name }).success).toBe(true);
    expect(officePathSchema.safeParse(name).success).toBe(false);
    expect(officePreviewPagesArgumentsSchema.safeParse({ path: name }).success).toBe(false);
  }
  await expect(readViewerDocument(registry, { projectId, path: "config.json" })).rejects.toThrow("不支持");
  await expect(readViewerDocument(registry, { projectId, path: "../outside.pdf" })).rejects.toThrow();
});
