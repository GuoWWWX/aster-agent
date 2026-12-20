# Office 文档（Word / Excel / PPT）读写、排版与编辑规范

`builtin.office` 为 Agent 提供纯后端 OOXML（`.docx` / `.xlsx` / `.pptx`）结构化读取、富样式创作与非破坏性局部编辑能力，并与前端右侧栏高保真文档预览、底部交付卡片及时间线卡片实时联动。

## 1. 读取文档：`office_read_document`

- `path`（必填）：工作区相对路径，支持 `.docx`、`.xlsx`、`.pptx`、`.csv` 和 `.pdf`。
- UTF-8 CSV 按记录解析，`maxRows` 默认 200、最多 500。检查 `truncated`，不要把截取的行数当作总数。修改 CSV 使用文本编辑工具。
- PDF 按 `startPage` 从第 1 页起每次最多读取 5 页文字，检查 `pageCount` 和各页的 `truncated`。扫描件可能没有文本层。PDF、CSV 不支持 Office 写入、局部编辑或截图工具。
- `.xlsx` 可选 `sheetName`、`maxRows`（`1..500`，默认 `200`）；`.pptx` 可选 `startSlide` / `endSlide`。

## 2. 创作或覆盖文档：`office_write_document`

- `mode`：`"overwrite"` 整篇创建或覆盖；`"merge"` 对 `.xlsx` 非破坏性替换/追加工作表，对 `.docx` / `.pptx` 保留原文件内容并追加新块或新页面。
- **Word (`.docx`)**：支持 `docx.pageSetup`（页面方向、页边距、默认中文字体/字号、页眉/页脚/页码）与富样式块 `title`、`heading`（1–4 级）、`paragraph`（混排 `runs[]` 含颜色/加粗/字号/超链接及对齐/首行缩进/行距）、`bullets` / `numbered`（原生多级编号）、`callout` 提示框、支持合并单元格/底色/斑马纹的 `table`、工作区图片 `image`、`divider`、`pageBreak`。
- **Excel (`.xlsx`)**：单元格支持 `{ value?, formula?, style? }`，内置常用数字格式缩写（`currency` / `percent` / `integer` / `decimal` / `date`）与 `SUM`/`AVERAGE`/`MIN`/`MAX`/`COUNT` 自动估值缓存；工作表支持 `merges` 合并单元格、`columnWidths: "auto"`、`freeze` 冻结行列、`autoFilter`、条件/范围样式 `rangeStyles`、斑马纹和边框。
- **PowerPoint (`.pptx`)**：支持 `pptx.theme` 5 套配色预设与页脚页码配置；每页支持 `cover` / `section` / `content` / `two_column` / `cards` / `image_left` / `image_right` / `blank` 8 种版式，支持 KPI 卡片组、双栏对比、主题配色表格、工作区插图、自由定位元素 `elements[]` 和演讲备注 `notes`。

## 3. 非破坏性局部编辑：`office_edit_document`

对已有文档做增量或精细修订时优先调用 `office_edit_document`，保留未修改部分的样式、图片与排版：

- **Word `docx.operations`**：`replace_text`、`append_blocks`、`insert_after_text`、`delete_paragraph`、`update_table_cell`。
- **Excel `xlsx.operations`**：`set_cells`、`set_range_style`、`append_rows`、`add_sheet`、`delete_sheet`、`rename_sheet`、`merge_cells`、`unmerge_cells`、`set_column_widths`、`replace_text`。
- **PowerPoint `pptx.operations`**：`replace_text`、`update_notes`、`append_slides`、`delete_slide`、`reorder_slides`。

## 4. 高级脚本引擎：`office_run_script`

- 针对 Excel 条件格式 / 数据验证 / 复杂工作簿处理、PPT 原生图表与多元素母版、Word 复杂排版或底层 OOXML 操作，内置了基于预打包库（`ExcelJS`、`docx`、`PptxGenJS`、`JSZip`）的 `office_run_script` 工具，无需用户本地安装 Python 或 Node 依赖即可直接生成多份 Office 文档并受工作区路径与命令审批策略保护。

## 5. 前端预览与交付卡片

- `office_write_document` / `office_edit_document` / `office_run_script` 成功后会触发 `fileChange`，自动刷新已打开的右侧栏预览（定比例防压缩 Word/PPT/Excel、双向滚动与 `Ctrl + 滚轮` 缩放），并在回答底部为每份生成文档显示可右键/下拉定位本地文件夹或默认应用打开的交付卡片。
