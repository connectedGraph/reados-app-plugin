/**
 * B 站视频引用元数据（标题 / 分 P 标题）契约。
 * 形状与 packages/renderer/src/video-metadata.ts 的 zod schema 对应；
 * zod v3 推断出的字段可选，这里对齐，运行时 schema 仍然严格。
 */
export interface BilibiliReferenceMetadata {
  bvid?: string; pageNumber?: number; title?: string; partTitle?: string;
  [key: string]: unknown;
}
export interface BilibiliReferenceMetadataResponse { metadata: BilibiliReferenceMetadata | null }
