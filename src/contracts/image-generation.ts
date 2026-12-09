/**
 * 图像生成事件与预览卡（reados/imageGeneration 通知）。
 * 纯类型；形状与 packages/renderer/src/image-generation-preview.ts 的 zod schema 对应。
 *
 * 注意：zod v3 经 .refine() 链式校验后推断出的输出类型会把字段全标成可选，
 * 这里相应放宽，运行时 schema 仍然严格。
 */
export interface ImageGenerationImage {
  outputId?: string; path?: string; sha256?: string; bytes?: number;
  mimeType?: 'image/png'; width?: number; height?: number;
  [key: string]: unknown;
}
export interface ImageGenerationError { code?: string; message?: string; [key: string]: unknown }

export interface ImageGenerationPreview {
  receiptId?: string; ownerThreadId?: string; threadId?: string; turnId?: string; itemId?: string;
  sourceKind?: 'mcp' | 'hosted';
  status?: 'running' | 'completed' | 'failed';
  revision?: number; startedAt?: number; completedAt?: number; sourceOrder?: number;
  image?: ImageGenerationImage;
  error?: ImageGenerationError;
  /** 事件要能当作 CodexNotification 传递，故保留索引签名。 */
  [key: string]: unknown;
}

export interface ImageGenerationEvent { method: 'reados/imageGeneration'; params: ImageGenerationPreview }
