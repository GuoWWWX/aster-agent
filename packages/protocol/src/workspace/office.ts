import { z } from "zod";

const MAX_OFFICE_ENTRY_NAME_LENGTH = 255;

export const officeDocxPreviewSchema = z
  .object({
    byteLength: z.number().int().nonnegative(),
    footer: z.string().optional(),
    header: z.string().optional(),
    headings: z.array(z.string()),
    html: z.string(),
    kind: z.literal("docx"),
    name: z.string().trim().min(1).max(MAX_OFFICE_ENTRY_NAME_LENGTH),
    orientation: z.enum(["portrait", "landscape"]).optional(),
    path: z.string().min(1),
    plainTextPreview: z.string(),
    projectId: z.string().uuid(),
    stats: z
      .object({
        paragraphs: z.number().int().nonnegative(),
        tables: z.number().int().nonnegative(),
        words: z.number().int().nonnegative(),
      })
      .strict(),
    warnings: z.array(z.string()),
  })
  .strict();

export const officeXlsxCellStyleSchema = z
  .object({
    align: z.enum(["left", "center", "right"]).optional(),
    backgroundColor: z.string().optional(),
    bold: z.boolean().optional(),
    borderBottom: z.string().optional(),
    borderLeft: z.string().optional(),
    borderRight: z.string().optional(),
    borderTop: z.string().optional(),
    color: z.string().optional(),
    fontSize: z.number().positive().max(72).optional(),
    italic: z.boolean().optional(),
    numFmt: z.string().optional(),
    strike: z.boolean().optional(),
    underline: z.boolean().optional(),
    verticalAlign: z.enum(["top", "middle", "bottom"]).optional(),
    wrapText: z.boolean().optional(),
  })
  .strict();

export const officeXlsxCellSchema = z
  .object({
    formula: z.string().optional(),
    style: officeXlsxCellStyleSchema.optional(),
    type: z.enum(["string", "number", "boolean", "formula", "empty"]),
    value: z.string(),
  })
  .strict();

export const officeXlsxMergeRangeSchema = z
  .object({
    endCol: z.number().int().nonnegative(),
    endRow: z.number().int().nonnegative(),
    startCol: z.number().int().nonnegative(),
    startRow: z.number().int().nonnegative(),
  })
  .strict();

export const officeXlsxSheetPreviewSchema = z
  .object({
    colCount: z.number().int().nonnegative(),
    colWidths: z.array(z.number().positive()).optional(),
    freezeCol: z.number().int().nonnegative().optional(),
    freezeRow: z.number().int().nonnegative().optional(),
    merges: z.array(officeXlsxMergeRangeSchema).optional(),
    name: z.string(),
    rowCount: z.number().int().nonnegative(),
    rowHeights: z.record(z.string(), z.number().positive()).optional(),
    rows: z.array(z.array(officeXlsxCellSchema)),
    truncated: z.boolean(),
  })
  .strict();

export const officeXlsxPreviewSchema = z
  .object({
    byteLength: z.number().int().nonnegative(),
    kind: z.literal("xlsx"),
    name: z.string().trim().min(1).max(MAX_OFFICE_ENTRY_NAME_LENGTH),
    path: z.string().min(1),
    projectId: z.string().uuid(),
    sheets: z.array(officeXlsxSheetPreviewSchema),
  })
  .strict();

export const officePptxTextRunSchema = z
  .object({
    bold: z.boolean().optional(),
    color: z.string().optional(),
    fontSize: z.number().positive().max(144).optional(),
    italic: z.boolean().optional(),
    text: z.string(),
    underline: z.boolean().optional(),
  })
  .strict();

export const officePptxTextParagraphSchema = z
  .object({
    align: z.enum(["left", "center", "right"]).optional(),
    bullet: z.boolean().optional(),
    runs: z.array(officePptxTextRunSchema),
  })
  .strict();

export const officePptxShapeElementSchema = z
  .object({
    borderColor: z.string().optional(),
    borderWidth: z.number().nonnegative().optional(),
    fillColor: z.string().optional(),
    h: z.number().min(0).max(100),
    kind: z.literal("shape"),
    paragraphs: z.array(officePptxTextParagraphSchema).optional(),
    shape: z.enum(["rect", "roundRect", "ellipse", "line"]).optional(),
    verticalAlign: z.enum(["top", "middle", "bottom"]).optional(),
    w: z.number().min(0).max(100),
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
  })
  .strict();

export const officePptxImageElementSchema = z
  .object({
    alt: z.string().optional(),
    dataUrl: z.string(),
    h: z.number().min(0).max(100),
    kind: z.literal("image"),
    w: z.number().min(0).max(100),
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
  })
  .strict();

export const officePptxTableCellSchema = z
  .object({
    align: z.enum(["left", "center", "right"]).optional(),
    bold: z.boolean().optional(),
    color: z.string().optional(),
    fillColor: z.string().optional(),
    fontSize: z.number().positive().max(72).optional(),
    text: z.string(),
  })
  .strict();

export const officePptxTableElementSchema = z
  .object({
    borderColor: z.string().optional(),
    h: z.number().min(0).max(100),
    kind: z.literal("table"),
    rows: z.array(z.array(officePptxTableCellSchema)),
    w: z.number().min(0).max(100),
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
  })
  .strict();

export const officePptxVisualElementSchema = z.discriminatedUnion("kind", [
  officePptxShapeElementSchema,
  officePptxImageElementSchema,
  officePptxTableElementSchema,
]);

export const officePptxSlidePreviewSchema = z
  .object({
    accentColor: z.string().optional(),
    backgroundColor: z.string().optional(),
    elements: z.array(officePptxVisualElementSchema).optional(),
    index: z.number().int().positive(),
    notes: z.string(),
    tables: z.array(z.array(z.array(z.string()))),
    texts: z.array(z.string()),
    title: z.string(),
  })
  .strict();

export const officePptxPreviewSchema = z
  .object({
    byteLength: z.number().int().nonnegative(),
    kind: z.literal("pptx"),
    name: z.string().trim().min(1).max(MAX_OFFICE_ENTRY_NAME_LENGTH),
    path: z.string().min(1),
    projectId: z.string().uuid(),
    slides: z.array(officePptxSlidePreviewSchema),
  })
  .strict();

export const officeDocumentPreviewSchema = z.discriminatedUnion("kind", [
  officeDocxPreviewSchema,
  officeXlsxPreviewSchema,
  officePptxPreviewSchema,
]);

export type OfficeDocxPreview = z.infer<typeof officeDocxPreviewSchema>;
export type OfficeXlsxCellStyle = z.infer<typeof officeXlsxCellStyleSchema>;
export type OfficeXlsxCell = z.infer<typeof officeXlsxCellSchema>;
export type OfficeXlsxMergeRange = z.infer<typeof officeXlsxMergeRangeSchema>;
export type OfficeXlsxSheetPreview = z.infer<typeof officeXlsxSheetPreviewSchema>;
export type OfficeXlsxPreview = z.infer<typeof officeXlsxPreviewSchema>;
export type OfficePptxTextRun = z.infer<typeof officePptxTextRunSchema>;
export type OfficePptxTextParagraph = z.infer<typeof officePptxTextParagraphSchema>;
export type OfficePptxShapeElement = z.infer<typeof officePptxShapeElementSchema>;
export type OfficePptxImageElement = z.infer<typeof officePptxImageElementSchema>;
export type OfficePptxTableCell = z.infer<typeof officePptxTableCellSchema>;
export type OfficePptxTableElement = z.infer<typeof officePptxTableElementSchema>;
export type OfficePptxVisualElement = z.infer<typeof officePptxVisualElementSchema>;
export type OfficePptxSlidePreview = z.infer<typeof officePptxSlidePreviewSchema>;
export type OfficePptxPreview = z.infer<typeof officePptxPreviewSchema>;
export type OfficeDocumentPreview = z.infer<typeof officeDocumentPreviewSchema>;

/** Converts a zero-based spreadsheet column index (0 -> A, 25 -> Z, 26 -> AA) into Excel letters. */
export function columnLetters(index: number): string {
  let current = index + 1;
  let result = "";
  while (current > 0) {
    const remainder = (current - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    current = Math.floor((current - 1) / 26);
  }
  return result;
}
