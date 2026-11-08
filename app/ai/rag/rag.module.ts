import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module';
import { EmbeddingModule } from '../embedding/embedding.module';
import { RetrieverService } from './retriever.service';

/**
 * RagModule —— 索引与检索。
 *
 * 依赖：
 *   EmbeddingGateway → EmbeddingModule
 *   VECTOR_STORE     → StoreModule
 *
 * 对外只导出 RetrieverService：切分器与配置解析都是内部细节，
 * 外部（tool 层、controller）只该调 ingestFromDirectory / retrieve。
 */
@Module({
  imports: [EmbeddingModule, StoreModule],
  providers: [RetrieverService],
  exports: [RetrieverService],
})
export class RagModule {}
