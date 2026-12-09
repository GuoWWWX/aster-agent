import type { WorkbenchExtension } from "../../../shared/extensions/types.js";
import { OfficeFileViewer } from "./office-file-viewer.js";
import { OfficeToolCard, OfficeToolTypeIcon } from "./office-tool-card.js";

/** Built-in frontend extension for Office document previewing (.docx/.xlsx/.pptx) and tool cards. */
export const BUILTIN_OFFICE_EXTENSION: WorkbenchExtension = {
  id: "builtin.office",
  name: "Office 文档套件",
  trustTier: "builtin",
  version: "1.0.0",
  fileViewers: [
    {
      editable: false,
      extensions: [".docx", ".xlsx", ".pptx"],
      id: "builtin.office.viewer",
      priority: 100,
      render: (props) => <OfficeFileViewer {...props} />,
      title: "Office 文档预览器",
    },
  ],
  toolRenderers: [
    {
      icon: ({ rawArguments, rawResult }) => (
        <OfficeToolTypeIcon rawArguments={rawArguments} rawResult={rawResult} size={15} />
      ),
      id: "builtin.office.tool-card",
      render: (props) => <OfficeToolCard {...props} />,
      title: "Office 文档操作卡片",
      toolNames: ["office_read_document", "office_write_document", "office_edit_document", "office_run_script"],
    },
  ],
};
