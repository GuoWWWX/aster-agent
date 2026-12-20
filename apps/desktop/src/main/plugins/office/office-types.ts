import { z } from "zod";
import { relativeProjectPathSchema } from "@agent/protocol";

export const officePathSchema = relativeProjectPathSchema
  .refine((value) => value.length > 0, "A workspace-relative Office file path is required.")
  .refine((value) => /\.(?:docx|xlsx|pptx)$/iu.test(value), "Only .docx, .xlsx, and .pptx files are supported.");

const alignSchema = z.enum(["left", "center", "right", "justify"]);
const colorSchema = z.string().trim().min(1).max(24);

/* ── Word (.docx) Schemas ─────────────────────────────────────────────── */

export const docxRunInputSchema = z.object({
  bold: z.boolean().optional(),
  color: colorSchema.optional(),
  fontFamily: z.string().trim().min(1).max(80).optional(),
  fontSize: z.number().min(6).max(120).optional(),
  highlight: colorSchema.optional(),
  href: z.string().trim().min(1).max(1_000).optional(),
  italic: z.boolean().optional(),
  strike: z.boolean().optional(),
  text: z.string().max(10_000),
  underline: z.boolean().optional(),
}).strict();

export const docxParagraphStyleSchema = z.object({
  align: alignSchema.optional(),
  backgroundColor: colorSchema.optional(),
  firstLineIndentChars: z.number().min(0).max(10).optional(),
  lineSpacing: z.number().min(0.8).max(4).optional(),
  spaceAfterPt: z.number().min(0).max(120).optional(),
  spaceBeforePt: z.number().min(0).max(120).optional(),
}).strict();

export const docxTableCellInputSchema = z.union([
  z.string().max(4_000),
  z.object({
    align: alignSchema.optional(),
    bold: z.boolean().optional(),
    colSpan: z.number().int().min(1).max(30).optional(),
    color: colorSchema.optional(),
    fill: colorSchema.optional(),
    fontSize: z.number().min(6).max(72).optional(),
    rowSpan: z.number().int().min(1).max(50).optional(),
    text: z.string().max(4_000),
  }).strict(),
]);

export const docxBlockSchema = z.discriminatedUnion("type", [
  z.object({
    align: alignSchema.optional(),
    color: colorSchema.optional(),
    subtitle: z.string().max(1_000).optional(),
    text: z.string().min(1).max(1_000),
    type: z.literal("title"),
  }).strict(),
  z.object({
    align: alignSchema.optional(),
    color: colorSchema.optional(),
    level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(1),
    text: z.string().min(1).max(2_000),
    type: z.literal("heading"),
  }).strict(),
  z.object({
    runs: z.array(docxRunInputSchema).min(1).max(200).optional(),
    style: docxParagraphStyleSchema.optional(),
    text: z.string().max(20_000).optional(),
    type: z.literal("paragraph"),
  }).strict().refine((value) => value.text !== undefined || value.runs !== undefined, {
    message: "Paragraph block requires either text or runs.",
  }),
  z.object({
    items: z.array(z.string().max(4_000)).min(1).max(200),
    level: z.number().int().min(0).max(2).optional(),
    type: z.literal("bullets"),
  }).strict(),
  z.object({
    items: z.array(z.string().max(4_000)).min(1).max(200),
    level: z.number().int().min(0).max(2).optional(),
    type: z.literal("numbered"),
  }).strict(),
  z.object({
    borderColor: colorSchema.optional(),
    fill: colorSchema.optional(),
    text: z.string().min(1).max(10_000),
    title: z.string().max(300).optional(),
    type: z.literal("callout"),
  }).strict(),
  z.object({
    borderColor: colorSchema.optional(),
    columnWidths: z.array(z.number().min(5).max(100)).max(30).optional(),
    headerFill: colorSchema.optional(),
    headerTextColor: colorSchema.optional(),
    headers: z.array(z.string().max(500)).max(30).optional(),
    rows: z.array(z.array(docxTableCellInputSchema).max(30)).max(500),
    type: z.literal("table"),
    zebraFill: colorSchema.optional(),
  }).strict(),
  z.object({
    align: z.enum(["left", "center", "right"]).optional(),
    caption: z.string().max(500).optional(),
    path: relativeProjectPathSchema.refine((value) => value.length > 0, "Image path is required."),
    type: z.literal("image"),
    widthPx: z.number().int().min(40).max(1_200).optional(),
  }).strict(),
  z.object({
    color: colorSchema.optional(),
    type: z.literal("divider"),
  }).strict(),
  z.object({
    type: z.literal("pageBreak"),
  }).strict(),
]);

export const docxPageSetupSchema = z.object({
  defaultFont: z.string().trim().min(1).max(80).optional(),
  defaultFontSize: z.number().min(8).max(36).optional(),
  footer: z.string().max(400).optional(),
  header: z.string().max(400).optional(),
  marginsMm: z.object({
    bottom: z.number().min(5).max(60).optional(),
    left: z.number().min(5).max(60).optional(),
    right: z.number().min(5).max(60).optional(),
    top: z.number().min(5).max(60).optional(),
  }).strict().optional(),
  orientation: z.enum(["portrait", "landscape"]).optional(),
  pageNumbers: z.boolean().optional(),
}).strict();

/* ── Excel (.xlsx) Schemas ────────────────────────────────────────────── */

export const xlsxCellStyleInputSchema = z.object({
  align: z.enum(["left", "center", "right"]).optional(),
  backgroundColor: colorSchema.optional(),
  bold: z.boolean().optional(),
  borderColor: colorSchema.optional(),
  borders: z.enum(["none", "thin", "medium", "bottom-double"]).optional(),
  color: colorSchema.optional(),
  fontSize: z.number().min(6).max(72).optional(),
  italic: z.boolean().optional(),
  numFmt: z.string().trim().min(1).max(64).optional(),
  strike: z.boolean().optional(),
  underline: z.boolean().optional(),
  verticalAlign: z.enum(["top", "middle", "bottom"]).optional(),
  wrapText: z.boolean().optional(),
}).strict();

export const xlsxPrimitiveSchema = z.union([z.string().max(4_000), z.number(), z.boolean(), z.null()]);

export const xlsxRichCellInputSchema = z.object({
  formula: z.string().trim().min(1).max(2_000).optional(),
  style: xlsxCellStyleInputSchema.optional(),
  value: xlsxPrimitiveSchema.optional(),
}).strict();

export const xlsxCellInputSchema = z.union([xlsxPrimitiveSchema, xlsxRichCellInputSchema]);

export const xlsxSheetInputSchema = z.object({
  autoFilter: z.union([z.boolean(), z.string().max(40)]).optional(),
  columnWidths: z.union([
    z.literal("auto"),
    z.array(z.number().min(3).max(120)).max(60),
  ]).optional(),
  defaultBorders: z.boolean().optional(),
  freeze: z.object({
    col: z.number().int().min(0).max(30).optional(),
    row: z.number().int().min(0).max(50).optional(),
  }).strict().optional(),
  headerStyle: xlsxCellStyleInputSchema.optional(),
  merges: z.array(z.string().trim().min(3).max(24)).max(200).optional(),
  name: z.string().trim().min(1).max(31),
  rangeStyles: z.array(z.object({
    range: z.string().trim().min(2).max(24),
    style: xlsxCellStyleInputSchema,
  }).strict()).max(200).optional(),
  rowHeights: z.record(z.string(), z.number().min(8).max(300)).optional(),
  rows: z.array(z.array(xlsxCellInputSchema).max(60)).max(2_000),
  zebraFill: colorSchema.optional(),
}).strict();

/* ── PowerPoint (.pptx) Schemas ───────────────────────────────────────── */

export const pptxThemePresetSchema = z.enum([
  "business_blue",
  "dark_tech",
  "warm_editorial",
  "minimal_light",
  "forest_green",
]);

export const pptxThemeSchema = z.object({
  accentColor: colorSchema.optional(),
  backgroundColor: colorSchema.optional(),
  fontFamily: z.string().trim().min(1).max(80).optional(),
  footer: z.string().max(200).optional(),
  preset: pptxThemePresetSchema.optional(),
  primaryColor: colorSchema.optional(),
  showSlideNumbers: z.boolean().optional(),
  textColor: colorSchema.optional(),
}).strict();

export const pptxTableInputSchema = z.union([
  z.array(z.array(z.string().max(500)).max(15)).max(25),
  z.object({
    borderColor: colorSchema.optional(),
    headerFill: colorSchema.optional(),
    headerTextColor: colorSchema.optional(),
    headers: z.array(z.string().max(500)).max(15).optional(),
    rows: z.array(z.array(z.string().max(500)).max(15)).max(25),
    zebraFill: colorSchema.optional(),
  }).strict(),
]);

export const pptxCustomElementSchema = z.discriminatedUnion("kind", [
  z.object({
    align: z.enum(["left", "center", "right"]).optional(),
    bold: z.boolean().optional(),
    color: colorSchema.optional(),
    fillColor: colorSchema.optional(),
    fontSize: z.number().min(8).max(72).optional(),
    h: z.number().min(1).max(100),
    kind: z.literal("text"),
    text: z.string().max(6_000),
    w: z.number().min(1).max(100),
    x: z.number().min(0).max(99),
    y: z.number().min(0).max(99),
  }).strict(),
  z.object({
    borderColor: colorSchema.optional(),
    borderWidthPt: z.number().min(0).max(12).optional(),
    fillColor: colorSchema.optional(),
    h: z.number().min(1).max(100),
    kind: z.literal("shape"),
    shape: z.enum(["rect", "roundRect", "ellipse"]).optional(),
    text: z.string().max(2_000).optional(),
    textColor: colorSchema.optional(),
    w: z.number().min(1).max(100),
    x: z.number().min(0).max(99),
    y: z.number().min(0).max(99),
  }).strict(),
  z.object({
    h: z.number().min(1).max(100),
    kind: z.literal("image"),
    path: relativeProjectPathSchema.refine((value) => value.length > 0),
    w: z.number().min(1).max(100),
    x: z.number().min(0).max(99),
    y: z.number().min(0).max(99),
  }).strict(),
]);

export const pptxSlideSchema = z.object({
  accentColor: colorSchema.optional(),
  backgroundColor: colorSchema.optional(),
  bullets: z.array(z.string().max(1_000)).max(30).optional(),
  cards: z.array(z.object({
    body: z.string().max(1_000),
    metric: z.string().max(80).optional(),
    title: z.string().min(1).max(200),
  }).strict()).max(6).optional(),
  columns: z.array(z.object({
    bullets: z.array(z.string().max(800)).max(20),
    heading: z.string().min(1).max(200),
  }).strict()).min(2).max(2).optional(),
  elements: z.array(pptxCustomElementSchema).max(40).optional(),
  image: z.object({
    caption: z.string().max(400).optional(),
    path: relativeProjectPathSchema.refine((value) => value.length > 0),
  }).strict().optional(),
  layout: z.enum(["cover", "section", "content", "two_column", "cards", "image_left", "image_right", "blank"]).optional(),
  notes: z.string().max(4_000).optional(),
  subtitle: z.string().max(600).optional(),
  table: pptxTableInputSchema.optional(),
  title: z.string().min(1).max(400),
}).strict();

/* ── Tool Arguments Schemas ───────────────────────────────────────────── */

export const officeReadArgumentsSchema = z.object({
  endSlide: z.number().int().positive().optional()
    .describe("Optional 1-based inclusive end slide number for .pptx."),
  maxRows: z.number().int().min(1).max(500).default(200)
    .describe("Maximum rows per worksheet or CSV file."),
  path: relativeProjectPathSchema.refine(value => /\.(docx|xlsx|pptx|csv|pdf)$/iu.test(value), "Unsupported document format.")
    .describe("Workspace-relative .docx, .xlsx, .pptx, .csv or .pdf path."),
  startPage: z.number().int().positive().optional().describe("First PDF page (1-based, up to 5 pages per call)."),
  sheetName: z.string().trim().min(1).max(120).optional()
    .describe("Optional exact worksheet name to read from .xlsx."),
  startSlide: z.number().int().positive().optional()
    .describe("Optional 1-based start slide number for .pptx."),
}).strict();

export const officeWriteArgumentsSchema = z.object({
  docx: z.object({
    blocks: z.array(docxBlockSchema).min(1).max(300),
    pageSetup: docxPageSetupSchema.optional(),
  }).strict().optional()
    .describe("Structured styled blocks and optional page setup for .docx files."),
  mode: z.enum(["overwrite", "merge"]).optional()
    .describe("overwrite replaces the file; merge preserves unaffected sheets/styles or appends content cleanly."),
  path: officePathSchema.describe("Workspace-relative output path ending in .docx, .xlsx, or .pptx."),
  pptx: z.object({
    slides: z.array(pptxSlideSchema).min(1).max(100),
    theme: pptxThemeSchema.optional(),
  }).strict().optional()
    .describe("Slides and optional deck theme for .pptx decks."),
  xlsx: z.object({
    sheets: z.array(xlsxSheetInputSchema).min(1).max(30),
  }).strict().optional()
    .describe("Worksheets, styles, merges, column widths, and formulas for .xlsx workbooks."),
}).strict();

export const docxEditOperationSchema = z.discriminatedUnion("type", [
  z.object({
    all: z.boolean().default(true),
    replaceWith: z.string().max(20_000),
    search: z.string().min(1).max(2_000),
    type: z.literal("replace_text"),
  }).strict(),
  z.object({
    blocks: z.array(docxBlockSchema).min(1).max(200),
    type: z.literal("append_blocks"),
  }).strict(),
  z.object({
    anchorText: z.string().min(1).max(1_000),
    blocks: z.array(docxBlockSchema).min(1).max(100),
    type: z.literal("insert_after_text"),
  }).strict(),
  z.object({
    matchText: z.string().min(1).max(1_000),
    type: z.literal("delete_paragraph"),
  }).strict(),
  z.object({
    colIndex: z.number().int().min(0).max(50),
    rowIndex: z.number().int().min(0).max(500),
    tableIndex: z.number().int().min(0).max(50).default(0),
    text: z.string().max(4_000),
    type: z.literal("update_table_cell"),
  }).strict(),
  z.object({
    all: z.boolean().optional(),
    matchText: z.string().min(1).max(1_000).optional(),
    paragraphIndex: z.number().int().min(0).max(5_000).optional(),
    style: z.object({
      align: alignSchema.optional(),
      backgroundColor: colorSchema.optional(),
      bold: z.boolean().optional(),
      color: colorSchema.optional(),
      firstLineIndentChars: z.number().min(0).max(10).optional(),
      fontFamily: z.string().trim().min(1).max(80).optional(),
      fontSize: z.number().min(6).max(120).optional(),
      highlight: colorSchema.optional(),
      italic: z.boolean().optional(),
      lineSpacing: z.number().min(0.8).max(4).optional(),
      spaceAfterPt: z.number().min(0).max(120).optional(),
      spaceBeforePt: z.number().min(0).max(120).optional(),
      strike: z.boolean().optional(),
      underline: z.boolean().optional(),
    }).strict(),
    type: z.literal("style_paragraphs"),
  }).strict().refine(
    (value) => value.matchText !== undefined || value.paragraphIndex !== undefined || value.all === true,
    { message: "style_paragraphs requires matchText, paragraphIndex, or all: true." },
  ),
  z.object({
    colIndex: z.number().int().min(0).max(50).optional(),
    headerRowOnly: z.boolean().optional(),
    rowIndex: z.number().int().min(0).max(500).optional(),
    style: z.object({
      align: alignSchema.optional(),
      bold: z.boolean().optional(),
      color: colorSchema.optional(),
      fill: colorSchema.optional(),
      fontFamily: z.string().trim().min(1).max(80).optional(),
      fontSize: z.number().min(6).max(72).optional(),
      italic: z.boolean().optional(),
      verticalAlign: z.enum(["top", "middle", "bottom"]).optional(),
    }).strict(),
    tableIndex: z.number().int().min(0).max(50).default(0),
    type: z.literal("style_table_cells"),
  }).strict(),
  z.object({
    marginsMm: z.object({
      bottom: z.number().min(5).max(80).optional(),
      left: z.number().min(5).max(80).optional(),
      right: z.number().min(5).max(80).optional(),
      top: z.number().min(5).max(80).optional(),
    }).strict().optional(),
    orientation: z.enum(["portrait", "landscape"]).optional(),
    type: z.literal("update_page_setup"),
  }).strict(),
]);

export const xlsxEditOperationSchema = z.discriminatedUnion("type", [
  z.object({
    cells: z.array(z.object({
      ref: z.string().trim().min(2).max(16),
      style: xlsxCellStyleInputSchema.optional(),
      value: xlsxPrimitiveSchema.optional(),
      formula: z.string().trim().min(1).max(2_000).optional(),
    }).strict()).min(1).max(500),
    sheetName: z.string().trim().min(1).max(31),
    type: z.literal("set_cells"),
  }).strict(),
  z.object({
    range: z.string().trim().min(2).max(24),
    sheetName: z.string().trim().min(1).max(31),
    style: xlsxCellStyleInputSchema,
    type: z.literal("set_range_style"),
  }).strict(),
  z.object({
    rows: z.array(z.array(xlsxCellInputSchema).max(60)).min(1).max(500),
    sheetName: z.string().trim().min(1).max(31),
    type: z.literal("append_rows"),
  }).strict(),
  z.object({
    sheet: xlsxSheetInputSchema,
    type: z.literal("add_sheet"),
  }).strict(),
  z.object({
    sheetName: z.string().trim().min(1).max(31),
    type: z.literal("delete_sheet"),
  }).strict(),
  z.object({
    newName: z.string().trim().min(1).max(31),
    oldName: z.string().trim().min(1).max(31),
    type: z.literal("rename_sheet"),
  }).strict(),
  z.object({
    range: z.string().trim().min(3).max(24),
    sheetName: z.string().trim().min(1).max(31),
    type: z.literal("merge_cells"),
  }).strict(),
  z.object({
    range: z.string().trim().min(3).max(24),
    sheetName: z.string().trim().min(1).max(31),
    type: z.literal("unmerge_cells"),
  }).strict(),
  z.object({
    sheetName: z.string().trim().min(1).max(31),
    type: z.literal("set_column_widths"),
    widths: z.record(z.string(), z.number().min(3).max(120)),
  }).strict(),
  z.object({
    replaceWith: z.string().max(4_000),
    search: z.string().min(1).max(500),
    sheetName: z.string().trim().min(1).max(31).optional(),
    type: z.literal("replace_text"),
  }).strict(),
]);

export const pptxEditOperationSchema = z.discriminatedUnion("type", [
  z.object({
    replaceWith: z.string().max(4_000),
    search: z.string().min(1).max(1_000),
    slideIndex: z.number().int().positive().optional(),
    type: z.literal("replace_text"),
  }).strict(),
  z.object({
    notes: z.string().max(4_000),
    slideIndex: z.number().int().positive(),
    type: z.literal("update_notes"),
  }).strict(),
  z.object({
    slides: z.array(pptxSlideSchema).min(1).max(50),
    theme: pptxThemeSchema.optional(),
    type: z.literal("append_slides"),
  }).strict(),
  z.object({
    slideIndex: z.number().int().positive(),
    type: z.literal("delete_slide"),
  }).strict(),
  z.object({
    order: z.array(z.number().int().positive()).min(1).max(200),
    type: z.literal("reorder_slides"),
  }).strict(),
  z.object({
    backgroundColor: colorSchema,
    slideIndex: z.number().int().positive().optional(),
    type: z.literal("style_slide"),
  }).strict(),
  z.object({
    matchText: z.string().min(1).max(1_000).optional(),
    slideIndex: z.number().int().positive().optional(),
    style: z.object({
      align: z.enum(["left", "center", "right"]).optional(),
      bold: z.boolean().optional(),
      color: colorSchema.optional(),
      fontFamily: z.string().trim().min(1).max(80).optional(),
      fontSize: z.number().min(8).max(144).optional(),
      italic: z.boolean().optional(),
      underline: z.boolean().optional(),
    }).strict(),
    type: z.literal("style_text"),
  }).strict(),
  z.object({
    matchText: z.string().min(1).max(1_000).optional(),
    shapeIndex: z.number().int().min(0).max(200).optional(),
    slideIndex: z.number().int().positive().optional(),
    style: z.object({
      borderColor: colorSchema.optional(),
      borderWidth: z.number().min(0).max(12).optional(),
      fillColor: colorSchema.optional(),
    }).strict(),
    type: z.literal("update_shape_style"),
  }).strict(),
]);

export const officePreviewPagesArgumentsSchema = z.object({
  endPage: z.number().int().positive().optional()
    .describe("可选：结束页码/幻灯片页码（含，1-based），默认从第 1 页起最多返回 4 页。"),
  pages: z.array(z.number().int().positive()).min(1).max(6).optional()
    .describe("可选：指定要渲染检查的 1-based 页码列表（例如 [1, 3, 5]），每次最多渲染 4 页，更多页请按 remainingPages 分批请求。"),
  path: officePathSchema.describe("Workspace-relative path to a .docx, .xlsx, or .pptx file."),
  sheetName: z.string().trim().min(1).max(120).optional()
    .describe("可选：仅针对 .xlsx，指定要渲染预览的工作表名称。"),
  startPage: z.number().int().positive().optional()
    .describe("可选：起始页码/幻灯片页码（1-based，默认 1）。"),
}).strict();

export const officeEditArgumentsSchema = z.object({
  docx: z.object({
    operations: z.array(docxEditOperationSchema).min(1).max(50),
  }).strict().optional(),
  path: officePathSchema.describe("Workspace-relative path to an existing .docx, .xlsx, or .pptx file."),
  pptx: z.object({
    operations: z.array(pptxEditOperationSchema).min(1).max(50),
  }).strict().optional(),
  xlsx: z.object({
    operations: z.array(xlsxEditOperationSchema).min(1).max(50),
  }).strict().optional(),
}).strict();

export const officeRunScriptArgumentsSchema = z.object({
  code: z.string().trim().min(1).max(64_000)
    .describe("JavaScript (CommonJS/async) code body executed inside the project workspace with pre-bundled ExcelJS, docx, PptxGenJS, JSZip, fs, fsp, path, workspaceDir, and resolveWorkspacePath(relPath)."),
  outputs: z.array(officePathSchema).min(1).max(10)
    .describe("One or more workspace-relative output .docx/.xlsx/.pptx paths generated by the script."),
  timeoutMs: z.number().int().min(1_000).max(60_000).optional()
    .describe("Optional execution timeout in milliseconds (default 30000, max 60000)."),
}).strict();

export type DocxRunInput = z.infer<typeof docxRunInputSchema>;
export type DocxParagraphStyleInput = z.infer<typeof docxParagraphStyleSchema>;
export type DocxTableCellInput = z.infer<typeof docxTableCellInputSchema>;
export type DocxBlockInput = z.infer<typeof docxBlockSchema>;
export type DocxPageSetupInput = z.infer<typeof docxPageSetupSchema>;
export type XlsxPrimitive = z.infer<typeof xlsxPrimitiveSchema>;
export type XlsxCellStyleInput = z.infer<typeof xlsxCellStyleInputSchema>;
export type XlsxRichCellInput = z.infer<typeof xlsxRichCellInputSchema>;
export type XlsxCellInput = z.infer<typeof xlsxCellInputSchema>;
export type XlsxSheetInput = z.infer<typeof xlsxSheetInputSchema>;
export type PptxThemePreset = z.infer<typeof pptxThemePresetSchema>;
export type PptxThemeInput = z.infer<typeof pptxThemeSchema>;
export type PptxTableInput = z.infer<typeof pptxTableInputSchema>;
export type PptxCustomElementInput = z.infer<typeof pptxCustomElementSchema>;
export type PptxSlideInput = z.infer<typeof pptxSlideSchema>;
export type DocxEditOperation = z.infer<typeof docxEditOperationSchema>;
export type XlsxEditOperation = z.infer<typeof xlsxEditOperationSchema>;
export type PptxEditOperation = z.infer<typeof pptxEditOperationSchema>;
export type OfficeEditInput = {
  docx?: { operations: readonly DocxEditOperation[] };
  path: string;
  pptx?: { operations: readonly PptxEditOperation[] };
  projectId: string;
  xlsx?: { operations: readonly XlsxEditOperation[] };
};
