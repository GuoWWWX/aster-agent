---
name: office-documents
description: 结构化读取、富样式创建与非破坏性局部编辑工作区内的 Word（.docx）、Excel（.xlsx）和 PowerPoint（.pptx）文档，并在右侧栏高保真预览。
---

# Office 文档协作规范

- 读取工作区中的 `.docx` / `.xlsx` / `.pptx` 时，直接调用 `office_read_document`，不要用 `read_file` 或 shell 暴力解压二进制文件。
- 新建或整篇重排使用 `office_write_document`；对现有文档改局部文字、单元格、样式、追加区块或调整幻灯片顺序时，优先使用 **`office_edit_document`**（非破坏性修改原 OOXML，保留原有样式、图片和未修改页/工作表）：
  - **Word (`.docx`)**：
    - `docx.pageSetup` 支持 `orientation`（`"portrait" | "landscape"`）、`marginsMm`、`defaultFont`（默认 `"Microsoft YaHei"`）、`defaultFontSize`、`header`、`footer`、`pageNumbers`。
    - `docx.blocks` 支持：`title`（居中主标题 + 副标题）、`heading`（1–4 级，可配颜色/对齐）、`paragraph`（支持 `runs[]` 混排加粗/斜体/颜色/高亮/字体/超链接，以及首行缩进 `firstLineIndentChars`、行距 `lineSpacing`、对齐）、`bullets` / `numbered`（原生多级列表，支持 `level` 0–2）、`callout`（带左强调线和底色的高亮提示框）、`table`（支持单元格 `fill` / `color` / `bold` / `align` / `colSpan` / `rowSpan`、表头底色 `headerFill`、斑马纹 `zebraFill` 与 `columnWidths`）、`image`（插工作区图片）、`divider` 和 `pageBreak`。
    - `office_edit_document` 支持 `replace_text`、`append_blocks`、`insert_after_text`、`delete_paragraph`、`update_table_cell`，以及精细样式调整：`style_paragraphs`（改字体/字号/颜色/高亮/加粗斜体下划线/对齐/段距行距/缩进/底色）、`style_table_cells`（改表头或指定行列的填充、字体颜色、对齐等）和 `update_page_setup`（纵向/横向与四周边距）。
  - **Excel (`.xlsx`)**：
    - 单元格既可直接传基础值（字符串以 `=` 开头即编码为公式并自动计算常用函数缓存值），也可传富对象 `{ value?, formula?, style? }`；`style` 支持 `bold`、`italic`、`color`、`backgroundColor`、`fontSize`、`align`、`verticalAlign`、`wrapText`、`borders`（`"thin" | "medium" | "bottom-double"`）与 `numFmt`（支持 `"currency"` / `"usd"` / `"percent"` / `"integer"` / `"decimal"` / `"date"` 或自定义格式串）。
    - 工作表支持 `merges`（如 `"A1:D1"`）、`columnWidths`（`"auto"` 或数组）、`rowHeights`、`freeze: { row, col }`、`autoFilter`、`headerStyle`、`zebraFill`、`defaultBorders`、`rangeStyles`。
    - `office_edit_document` 支持 `set_cells`、`set_range_style`、`append_rows`、`add_sheet`、`delete_sheet`、`rename_sheet`、`merge_cells`、`unmerge_cells`、`set_column_widths`、`replace_text`。
  - **PowerPoint (`.pptx`)**：
    - `pptx.theme` 支持 5 套配色预设（`"business_blue" | "dark_tech" | "warm_editorial" | "minimal_light" | "forest_green"`）及自定义颜色、字体、页脚和页码显示。
    - 每页支持 `layout`（`"cover" | "section" | "content" | "two_column" | "cards" | "image_left" | "image_right" | "blank"`）、`subtitle`、`columns`（双栏）、`cards`（指标卡片网格）、`image`（插工作区图片）、样式化 `table`、`elements`（自由定位文本/形状/图片）及演讲者备注 `notes`。
    - `office_edit_document` 支持 `replace_text`、`update_notes`、`append_slides`、`delete_slide`、`reorder_slides`，以及精细样式调整：`style_slide`（修改幻灯片背景色）、`style_text`（调整匹配段落字体/字号/颜色/加粗/对齐）和 `update_shape_style`（修改形状填充色与边框线）。
- **多页渲染预览检查（`office_preview_pages`）**：
  - 修改完 `.docx`、`.pptx` 或 `.xlsx` 后，可调用 `office_preview_pages` 获取文档实际渲染后的视觉预览图（单次默认返回前 4 页，支持通过 `pages: [1, 3, 5]` 或 `startPage`/`endPage`、`sheetName` 指定任意最多 6 个页码/幻灯片/工作表切片）直接目视核对排版、颜色、间距和分页效果，无需猜测。
- **高级复杂生成与图表脚本（`office_run_script`，预置专业库）**：
  - 当遇到标准工具难以覆盖的场景（例如 Excel 条件格式/数据验证/大表复杂转换、PPT 原生图表/复杂图形、Word 复杂嵌套排版或底层 OOXML 修改）时，**不要调用 `run_command` 折腾外部 Python/npm**，直接调用内置的 `office_run_script`。
  - 脚本运行环境零依赖预置了 `ExcelJS`、`docx`、`PptxGenJS`、`JSZip`（既可直接使用全局变量，也可 `require("exceljs")` 等），并提供 `workspaceDir` 与越界校验函数 `resolveWorkspacePath(relPath)`；只需声明 `outputs: [...]`，执行后同样自动校验归档完整性、刷新侧边预览并生成底部交付卡片。
- 写入或编辑完成后工作区会自动发出 `fileChange` 事件，正在右侧栏预览该文档时会自动刷新，并在助手回复底部生成可点击预览/本地打开的交付卡片。
