import { z } from "zod";
export {
  columnLetters,
  officeDocumentPreviewSchema,
  officeDocxPreviewSchema,
  officePptxImageElementSchema,
  officePptxPreviewSchema,
  officePptxShapeElementSchema,
  officePptxSlidePreviewSchema,
  officePptxTableCellSchema,
  officePptxTableElementSchema,
  officePptxTextParagraphSchema,
  officePptxTextRunSchema,
  officePptxVisualElementSchema,
  officeXlsxCellSchema,
  officeXlsxCellStyleSchema,
  officeXlsxMergeRangeSchema,
  officeXlsxPreviewSchema,
  officeXlsxSheetPreviewSchema,
  type OfficeDocumentPreview,
  type OfficeDocxPreview,
  type OfficePptxImageElement,
  type OfficePptxPreview,
  type OfficePptxShapeElement,
  type OfficePptxSlidePreview,
  type OfficePptxTableCell,
  type OfficePptxTableElement,
  type OfficePptxTextParagraph,
  type OfficePptxTextRun,
  type OfficePptxVisualElement,
  type OfficeXlsxCell,
  type OfficeXlsxCellStyle,
  type OfficeXlsxMergeRange,
  type OfficeXlsxPreview,
  type OfficeXlsxSheetPreview,
} from "./office.js";

export {
  buildProjectRootDisplayNames,
  deriveDefaultProjectName,
  formatMultiRootVirtualPath,
  getProjectRootPaths,
  isMultiRootProject,
  isVirtualRootDirectory,
  MULTI_ROOT_VIRTUAL_PREFIX,
  parseMultiRootPath,
  resolveProjectEntryAbsolutePath,
  type ParsedMultiRootPath,
  type ProjectRootsLike,
} from "./project-roots.js";

const MAX_PROJECT_NAME_LENGTH = 160;
const MAX_PROJECT_ROOTS = 64;
const MAX_PROJECT_ENTRY_NAME_LENGTH = 255;
const MAX_PROJECT_PATH_LENGTH = 32_767;
const MAX_PROJECT_FILE_CONTENT_LENGTH = 2_100_000;

function isSafeRelativeProjectPath(value: string): boolean {
  if (value.length === 0) {
    return true;
  }

  return (
    !value.startsWith("/") &&
    !value.includes("\\") &&
    !value.includes("\u0000") &&
    value.split("/").every(
      (segment) => segment.length > 0 && segment !== "." && segment !== ".."
    )
  );
}

export const projectIdSchema = z.string().uuid();

export const relativeProjectPathSchema = z
  .string()
  .max(MAX_PROJECT_PATH_LENGTH)
  .refine(isSafeRelativeProjectPath, {
    message: "Project paths must be relative POSIX paths inside the project root."
  });

export const projectSummarySchema = z
  .object({
    id: projectIdSchema,
    isPinned: z.boolean().optional(),
    name: z.string().trim().min(1).max(MAX_PROJECT_NAME_LENGTH),
    rootPath: z.string().trim().min(1).max(MAX_PROJECT_PATH_LENGTH),
    rootPaths: z
      .array(z.string().trim().min(1).max(MAX_PROJECT_PATH_LENGTH))
      .min(1)
      .max(MAX_PROJECT_ROOTS)
      .optional(),
    showTeamsInNavigator: z.boolean().optional()
  })
  .strict();

export const pickProjectDirectoriesResponseSchema = z
  .array(z.string().trim().min(1).max(MAX_PROJECT_PATH_LENGTH))
  .max(MAX_PROJECT_ROOTS);

export const createProjectInputSchema = z
  .object({
    name: z.string().trim().max(MAX_PROJECT_NAME_LENGTH).optional(),
    rootPaths: z
      .array(z.string().trim().min(1).max(MAX_PROJECT_PATH_LENGTH))
      .min(1)
      .max(MAX_PROJECT_ROOTS)
  })
  .strict();

export const updateProjectInputSchema = z
  .object({
    name: z.string().trim().max(MAX_PROJECT_NAME_LENGTH).optional(),
    projectId: projectIdSchema,
    rootPaths: z
      .array(z.string().trim().min(1).max(MAX_PROJECT_PATH_LENGTH))
      .min(1)
      .max(MAX_PROJECT_ROOTS)
  })
  .strict();

export const projectReferenceInputSchema = z
  .object({ projectId: projectIdSchema })
  .strict();

export const renameProjectInputSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_PROJECT_NAME_LENGTH),
    projectId: projectIdSchema
  })
  .strict();

export const setProjectPinnedInputSchema = z
  .object({
    pinned: z.boolean(),
    projectId: projectIdSchema
  })
  .strict();

export const setProjectTeamsInNavigatorInputSchema = z
  .object({
    projectId: projectIdSchema,
    showTeamsInNavigator: z.boolean()
  })
  .strict();

export const reorderProjectsInputSchema = z
  .object({
    projectIds: z.array(projectIdSchema).min(1).max(1_000)
  })
  .strict();

export const projectEntryKindSchema = z.enum(["directory", "file", "symlink"]);
export const javaDeclarationKindSchema = z.enum([
  "annotation",
  "class",
  "enum",
  "interface",
  "record"
]);

export const projectEntrySchema = z
  .object({
    javaDeclarationKind: javaDeclarationKindSchema.optional(),
    kind: projectEntryKindSchema,
    modifiedAt: z.string().datetime().optional(),
    name: z.string().trim().min(1).max(MAX_PROJECT_ENTRY_NAME_LENGTH),
    path: relativeProjectPathSchema
  })
  .strict();

export const listProjectEntriesInputSchema = z
  .object({
    directoryPath: relativeProjectPathSchema,
    projectId: projectIdSchema
  })
  .strict();

export const projectDirectoryListingSchema = z
  .object({
    directoryPath: relativeProjectPathSchema,
    entries: z.array(projectEntrySchema),
    projectId: projectIdSchema,
    truncated: z.boolean()
  })
  .strict();

export const readProjectFileInputSchema = z
  .object({
    path: relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A file path is required."
    }),
    projectId: projectIdSchema
  })
  .strict();

export const writeProjectFileInputSchema = z
  .object({
    content: z.string().max(MAX_PROJECT_FILE_CONTENT_LENGTH),
    /** Content read at open time; `null` asserts the file did not exist yet. */
    expectedContent: z.string().max(MAX_PROJECT_FILE_CONTENT_LENGTH).nullable(),
    path: relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A file path is required."
    }),
    projectId: projectIdSchema
  })
  .strict();

/**
 * `path` is the raw image reference authored inside the Markdown file — it can contain
 * `../` segments or a leading `/` (project-root-relative), so it intentionally does not
 * use `relativeProjectPathSchema`. The server resolves it against `sourcePath`'s directory
 * and re-validates the result before touching the filesystem.
 */
export const readProjectPreviewImageInputSchema = z
  .object({
    path: z.string().trim().min(1).max(MAX_PROJECT_PATH_LENGTH),
    projectId: projectIdSchema,
    sourcePath: relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A source file path is required."
    })
  })
  .strict();

export const projectPreviewImageSchema = z
  .object({
    data: z.string(),
    mimeType: z.string().trim().min(1)
  })
  .strict();

export const createProjectEntryInputSchema = z
  .object({
    kind: z.enum(["directory", "file"]),
    path: relativeProjectPathSchema
      .refine((value) => value.length > 0, {
        message: "A project entry path is required."
      })
      .refine((value) => (value.split("/").at(-1)?.length ?? 0) <= MAX_PROJECT_ENTRY_NAME_LENGTH, {
        message: "The project entry name is too long."
      }),
    projectId: projectIdSchema
  })
  .strict();

export const projectFileSchema = z
  .object({
    byteLength: z.number().int().nonnegative(),
    content: z.string().max(MAX_PROJECT_FILE_CONTENT_LENGTH).nullable(),
    isBinary: z.boolean(),
    name: z.string().trim().min(1).max(MAX_PROJECT_ENTRY_NAME_LENGTH),
    path: relativeProjectPathSchema,
    projectId: projectIdSchema,
    truncated: z.boolean()
  })
  .strict();

export const projectListResponseSchema = z.array(projectSummarySchema);
export const addProjectResponseSchema = projectSummarySchema.nullable();

export const readProjectOfficePreviewInputSchema = z
  .object({
    path: relativeProjectPathSchema
      .refine((value) => value.length > 0, {
        message: "A file path is required."
      })
      .refine((value) => /\.(?:docx|xlsx|pptx)$/iu.test(value), {
        message: "Office preview supports .docx, .xlsx, and .pptx files."
      }),
    projectId: projectIdSchema
  })
  .strict();

export const projectFileActionInputSchema = z
  .object({
    path: relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A file path is required."
    }),
    projectId: projectIdSchema
  })
  .strict();

export const systemEditorSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(80),
  })
  .strict();

export const systemEditorListResponseSchema = z.array(systemEditorSchema);

export const openProjectFileWithEditorInputSchema = z
  .object({
    editorId: z.string().trim().min(1).max(64),
    line: z.number().int().positive().optional(),
    path: relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A file path is required.",
    }),
    projectId: projectIdSchema,
  })
  .strict();

export type SystemEditor = z.infer<typeof systemEditorSchema>;
export type OpenProjectFileWithEditorInput = z.infer<typeof openProjectFileWithEditorInputSchema>;

export type ProjectSummary = z.infer<typeof projectSummarySchema>;
export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectInputSchema>;
export type ProjectReferenceInput = z.infer<typeof projectReferenceInputSchema>;
export type RenameProjectInput = z.infer<typeof renameProjectInputSchema>;
export type SetProjectPinnedInput = z.infer<typeof setProjectPinnedInputSchema>;
export type SetProjectTeamsInNavigatorInput = z.infer<
  typeof setProjectTeamsInNavigatorInputSchema
>;
export type ReorderProjectsInput = z.infer<typeof reorderProjectsInputSchema>;
export type ProjectEntry = z.infer<typeof projectEntrySchema>;
export type ProjectEntryKind = z.infer<typeof projectEntryKindSchema>;
export type JavaDeclarationKind = z.infer<typeof javaDeclarationKindSchema>;
export type ListProjectEntriesInput = z.infer<typeof listProjectEntriesInputSchema>;
export type ProjectDirectoryListing = z.infer<typeof projectDirectoryListingSchema>;
export type ReadProjectFileInput = z.infer<typeof readProjectFileInputSchema>;
export type WriteProjectFileInput = z.infer<typeof writeProjectFileInputSchema>;
export type ReadProjectPreviewImageInput = z.infer<typeof readProjectPreviewImageInputSchema>;
export type ProjectPreviewImage = z.infer<typeof projectPreviewImageSchema>;
export type CreateProjectEntryInput = z.infer<typeof createProjectEntryInputSchema>;
export type ProjectFile = z.infer<typeof projectFileSchema>;
export type ReadProjectOfficePreviewInput = z.infer<typeof readProjectOfficePreviewInputSchema>;
export type ProjectFileActionInput = z.infer<typeof projectFileActionInputSchema>;
