import { Module } from '@nestjs/common';
import { EmbeddingGateway } from './embedding.gateway';

/**
 * EmbeddingModule —— 向量化。
 *
 * 只导出网关：provider 的解析与重试都在网关内部，
 * 外部不需要知道用的是哪家 /embeddings。
 */
@Module({
  providers: [EmbeddingGateway],
  exports: [EmbeddingGateway],
})
export class EmbeddingModule {}
