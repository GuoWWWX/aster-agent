# Office 文档（Word / Excel / PPT）读写与预览规范

`builtin.office` 为 Agent 提供纯后端 OOXML（`.docx` / `.xlsx` / `.pptx`）结构化读写能力，并与前端右侧栏文档预览、时间线工具卡片实时联动。

## 1. 读取文档：`office_read_document`

- `path`（必填）：工作区相对路径，必须以 `.docx`、`.xlsx` 或 `.pptx` 结尾。
- `.xlsx` 可选参数：
  - `sheetName`：精确读取指定工作表名称；省略时读取全部工作表。
  - `maxRows`：每个工作表最多返回行数（默认 `200`，范围 `1..500`）。
- `.pptx` 可选参数：
  - `startSlide` / `endSlide`：1-based 起止页码，避免超长演示文稿一次性占用过多上下文。

## 2. 创建或更新文档：`office_write_document`

操作复杂文档或排版要求高时，建议先调用 `load_skill({ skillId: "office-documents" })` 获取完整样式建议。非 `full_access` 模式下写入会经过人类确认。

- `path`（必填）：目标文件路径（`.docx` / `.xlsx` / `.pptx`）。
- `mode`（可选）：
  - `"overwrite"`：新建或覆盖写入整个文档。
  - `"merge"`：增量更新既有文档——对 `.xlsx` 可保留未提及的既有工作表并仅新增/替换传入工作表；对 `.docx` / `.pptx` 追加新段落块或新幻灯片页。
- **Word (`.docx`) 结构 `docx.blocks`**：
  - `heading`：`{ type: "heading", level: 1 | 2 | 3, text }`
  - `paragraph`：`{ type: "paragraph", text }`
  - `bullets` / `numbered`：`{ type: "bullets" | "numbered", items: string[] }`
  - `table`：`{ type: "table", headers?: string[], rows: string[][] }`
- **Excel (`.xlsx`) 结构 `xlsx.sheets`**：
  - 每个工作表 `{ name, rows }`（`name` 最长 31 字符；`rows` 为二维数组，单元格支持 `string | number | boolean | null`）。
  - **公式支持**：字符串以 `=` 开头（如 `"=SUM(B2:B10)"`、`"=B2*1.06"`）会自动编码为真正的 Excel OOXML 公式节点 `<f>`。
- **PowerPoint (`.pptx`) 结构 `pptx.slides`**：
  - 每页 `{ title, bullets?: string[], table?: string[][], notes?: string }`，同时写入正文、原生表格与演讲者备注。

## 3. 前端预览与自动刷新

- `office_write_document` 执行成功后会随工具结果发出 `fileChange` 事件；
- 若用户右侧栏正在预览同一 `.docx` / `.xlsx` / `.pptx` 文件，`OfficeFileViewer` 会自动收到变更并重新渲染内容（Word 经 HTML XSS 清洗转义后展示；Excel 支持多工作表切换与公式显示；PPT 支持分页浏览、表格与演讲者备注）。
- 时间线中的 `office_read_document` / `office_write_document` 卡片也支持点击路径直接在右侧栏打开对应文档。
