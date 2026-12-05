---
name: office-documents
description: 结构化读取、创建和修改工作区内的 Word（.docx）、Excel（.xlsx）和 PowerPoint（.pptx）文档，并在右侧栏实时渲染预览。
---

# Office 文档协作规范

- 读取工作区中的 `.docx` / `.xlsx` / `.pptx` 时，直接调用 `office_read_document`，不要用 `read_file` 或 shell 暴力解压二进制文件。
- 创建或修改文档时，使用 `office_write_document`：
  - `.docx`：通过 `docx.blocks` 组合清晰的 `heading`（1-3 级）、`paragraph`、`bullets`、`numbered` 和 `table`；追加内容可用 `mode="merge"`。
  - `.xlsx`：首行放表头，数值和布尔用原生数字/布尔类型，计算列以 `=` 开头传入公式（如 `=SUM(B2:B10)`）；仅更新部分工作表时优先用 `mode="merge"` 保留其他工作表。
  - `.pptx`：每页包含简洁 `title`、要点 `bullets`、可选 `table` 与演讲备注 `notes`；增量扩页使用 `mode="merge"`。
- 写入完成后，工作区会自动发出 `fileChange` 事件；若用户正在右侧工作区打开该文档，预览插件会自动刷新展示最新渲染结果。
