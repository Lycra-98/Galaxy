import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module';
import { RetrieverService } from './retriever.service';

/**
 * RagModule —— 索引与检索。
 *
 * 依赖：
 *   VECTOR_STORE → StoreModule
 *   向量化       → 由 resolveEmbedder 按 ai.embedding 直接解析，
 *                  不再经过单独的 EmbeddingModule（那一层已并入 rag/internal）
 *
 * 对外只导出 RetrieverService：切分器与配置解析都是内部细节，
 * 外部（tool 层、controller）只该调 ingestFromDirectory / retrieve。
 */
@Module({
  imports: [StoreModule],
  providers: [RetrieverService],
  exports: [RetrieverService],
})
export class RagModule {}
