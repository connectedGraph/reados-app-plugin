/**
 * 文本文件读写契约（/api/files/:id/text、/api/artifacts/text）。
 * 纯类型，bundle 里被擦除；字段按 TextDocumentViewer.tsx 与 text-document-api.ts 的用法反推。
 */
export type TextFileEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030';

export interface TextFileDocument {
  text: string;
  /** 原始字节数（不是字符数），用于判断预览是否被截断。 */
  size: number;
  encoding: TextFileEncoding;
  /** 服务端内容版本号，每次写入后变；冲突检测用。 */
  contentRevision: string;
  /** 行尾风格，保存时原样带回，避免把 CRLF 改成 LF。 */
  newline?: 'lf' | 'crlf';
  [key: string]: unknown;
}

export interface TextFileUpdate {
  text: string;
  /** 提交时的基准版本；与服务端不一致会返回 TEXT_CONFLICT。 */
  contentRevision: string;
  encoding?: TextFileEncoding;
}

export interface TextFileSaveResult {
  document: TextFileDocument;
  /** 保存后的文件记录（大小、修订号已更新）。 */
  file: import('./index.ts').FileRecord;
}
