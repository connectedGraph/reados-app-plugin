/** Office files stay ordinary downloadable files; this table selects the native viewer. */
const formats = {
  doc:  ['word', 'application/msword'],
  docx: ['word', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls:  ['cell', 'application/vnd.ms-excel'],
  xlsx: ['cell', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ppt:  ['slide', 'application/vnd.ms-powerpoint'],
  pptx: ['slide', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
} as const;

type FileType = keyof typeof formats;
export function officeFormat(name: string | undefined) {
  const match = name?.match(/\.([a-z0-9]+)$/i);
  const ext = match?.[1].toLowerCase();
  if (!ext || !Object.hasOwn(formats, ext)) return;
  const fileType = ext as FileType;
  const [documentType, mimeType] = formats[fileType];
  return {fileType, documentType, mimeType};
}

export interface OfficeViewerResponse {
  viewerOrigin: string;
  scriptUrl: string;
  config: {
    documentType: 'word' | 'cell' | 'slide';
    document: {fileType: FileType; key: string; title: string; url: string;
      permissions: {edit: false; download: true; print: true}};
    editorConfig: {mode: 'view'; lang: 'zh-CN'; coEditing: {mode: 'strict'; change: false}; customization:{anonymous:{request:false}}};
    token: string;
  };
}
