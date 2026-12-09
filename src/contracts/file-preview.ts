export interface FilePreviewMetadata {
  fileId?: string;
  contentRevision?: string;
  truncated?: boolean;
  [key: string]: unknown;
}
