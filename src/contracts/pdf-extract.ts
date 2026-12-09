export interface PdfExtractPreviewPage {
  physicalPage: number;
  pageLabel?: string;
}

export interface PdfExtractPreviewSource {
  name?: string;
  fileId?: string;
  path?: string;
  [key: string]: any;
}

export interface PdfExtractPreview {
  manifestPath: string;
  manifestSha256: string;
  pageLabelKind?: 'physical' | 'book' | string;
  pages: PdfExtractPreviewPage[];
  source?: PdfExtractPreviewSource;
  extractedPdfPath?: string;
  sourceSnapshotPath?: string;
  [key: string]: any;
}

export interface PdfExtractPreviewEvent {
  method: 'reados/pdfExtract';
  params: any;
}

export interface PdfExtractReferenceRequest {
  [key: string]: any;
}
