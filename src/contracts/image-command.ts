export interface ImageCommandImage {
  path: string;
  mediaPath?: string;
  mimeType: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  receiptId: string;
  outputId: string;
  detail: 'high' | 'original' | string;
  sourcePath?: string;
  figurePath?: string;
  figureSha256?: string;
  figureBytes?: number;
  preview?: Record<string, unknown>;
}

export interface ImageCommandPreview {
  ownerThreadId: string;
  threadId: string;
  turnId: string;
  itemId?: string;
  deliveryRecovery?: true;
  requestId: string;
  operation: 'generate' | 'edit' | 'view';
  revision: number;
  startedAt: number;
  completedAt: number;
  status?: 'completed' | 'failed';
  error?: { code: string; message: string };
  stdout: string;
  stdoutSha256: string;
  images: ImageCommandImage[];
  chatPath?: string;
  [key: string]: unknown;
}

export interface ImageCommandEvent {
  method: 'reados/imageCommand';
  params: ImageCommandPreview;
}
