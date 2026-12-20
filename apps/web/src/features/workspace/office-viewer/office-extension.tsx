import type { WorkbenchExtension } from "../../../shared/extensions/types.js";
import { lazy, Suspense } from "react";
import { OfficeFileViewer } from "./office-file-viewer.js";
import { OfficeToolCard, OfficeToolTypeIcon } from "./office-tool-card.js";

const CsvViewer = lazy(() => import("./csv-viewer.js"));
const PdfViewer = lazy(() => import("./pdf-viewer.js"));

/** Built-in frontend extension for Office document previewing (.docx/.xlsx/.pptx) and tool cards. */
export const BUILTIN_OFFICE_EXTENSION: WorkbenchExtension = {
  id: "builtin.office",
  name: "Office 文档套件",
  trustTier: "builtin",
  version: "1.0.0",
  fileViewers: [
    {
      id: "builtin.office.csv", title: "CSV 表格", extensions: [".csv"], editable: false,
      render: props => <Suspense fallback="正在加载表格…"><CsvViewer {...props} /></Suspense>,
    },
    {
      id: "builtin.office.pdf", title: "PDF 阅读器", extensions: [".pdf"], editable: false,
      render: props => <Suspense fallback="正在加载 PDF…"><PdfViewer key={JSON.stringify([props.projectId, props.filePath, props.contentRevision])} {...props} /></Suspense>,
    },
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
