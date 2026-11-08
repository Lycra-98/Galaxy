import { Inject, Injectable, Logger } from '@nestjs/common';
import fs from 'fs/promises';
import path from 'path';
import { createRequire } from 'module';
import { ConfigService } from '../../config/config.service';
import { EmbeddingGateway } from '../embedding/embedding.gateway';
import { VECTOR_STORE } from '../store/store.interface';
import type { VectorHit, VectorStore } from '../store/store.interface';
import { resolveRagOptions } from './internal/load-rag-config';

const runtimeRequire = createRequire(__filename);

/** 入库时扫描的文档类型。只认纯文本，二进制没有意义。 */
const TEXT_PATTERN = '**/*.{md,markdown,txt}';

/** ingestFromDirectory 的结果。 */
export interface IngestResult {
  /** 成功入库的文件数。 */
  ingested: number;
  /** 写进向量库的片段数。 */
  chunks: number;
  /** 跳过的文件（读失败 / 空文件），便于排查。 */
  skipped: string[];
}

/**
 * RetrieverService —— 索引与检索。
 *
 * 两个动作：
 *   ingestFromDirectory(dir)  文档 → 切分 → 向量化 → 写向量库
 *   retrieve(query, topK?)    问题 → 向量化 → 查库 → 命中片段
 *
 * 参数（切多大、取几条、工具叫什么）全部来自 ai.rag，经 resolveRagOptions 合并默认值。
 * 框架**不认识任何具体文档**：素材目录由配置给，内容全来自业务仓。
 *
 * 为什么检索走 tool 而不是 skill：
 *   skill 是业务写的能力（要写 execute）；检索是框架能力（切分/向量化/查库都是框架的），
 *   业务只提供素材与参数。做成 skill 等于让每个项目重复实现一遍 RAG。
 */
@Injectable()
export class RetrieverService {
  private readonly logger = new Logger(RetrieverService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly embeddingGateway: EmbeddingGateway,
    @Inject(VECTOR_STORE) private readonly vectorStore: VectorStore,
  ) {}

  /**
   * 把目录下的文本文档入库。
   *
   * 幂等：记录 id 是 `${docId}#${index}`，重复入库是覆盖而不是追加 ——
   * 所以改完文档重跑一次就够，不需要先清库。
   */
  async ingestFromDirectory(dir: string): Promise<IngestResult> {
    const options = resolveRagOptions(this.configService);
    const absoluteDir = path.isAbsolute(dir) ? dir : path.resolve(process.cwd(), dir);

    const files = await this.listFiles(absoluteDir);

    if (files.length === 0) {
      this.logger.warn(`素材目录里没有可入库的文档：${absoluteDir}`);

      return { ingested: 0, chunks: 0, skipped: [] };
    }

    let ingested = 0;
    let chunkCount = 0;
    const skipped: string[] = [];

    for (const file of files) {
      const docId = toDocId(absoluteDir, file);

      let text: string;
      try {
        text = await fs.readFile(file, 'utf8');
      } catch (error) {
        this.logger.warn(
          `读取失败，已跳过 ${docId}：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        skipped.push(docId);
        continue;
      }

      const chunks = options.chunker.chunk(text, { docId, source: file });

      if (chunks.length === 0) {
        skipped.push(docId);
        continue;
      }

      const vectors = await this.embeddingGateway.embed(chunks.map((item) => item.text));

      await this.vectorStore.upsert(
        chunks.map((item, position) => ({
          id: `${docId}#${item.index}`,
          docId,
          text: item.text,
          embedding: vectors[position],
          meta: item.meta,
        })),
      );

      ingested += 1;
      chunkCount += chunks.length;
    }

    this.logger.log(
      `入库完成：${ingested} 个文档 / ${chunkCount} 个片段（目录 ${absoluteDir}）`,
    );

    return { ingested, chunks: chunkCount, skipped };
  }

  /**
   * 检索。
   *
   * @param query 自然语言问题
   * @param topK  覆盖配置里的 ai.rag.topK（内部调用才用得到；模型没有这个旋钮）
   */
  async retrieve(query: string, topK?: number): Promise<VectorHit[]> {
    const options = resolveRagOptions(this.configService);
    const limit = topK && topK > 0 ? Math.floor(topK) : options.topK;

    const [vector] = await this.embeddingGateway.embed([query]);

    if (!vector) {
      throw new Error('向量化没有返回结果，无法检索');
    }

    return this.vectorStore.query(vector, limit);
  }

  /** 列出目录下的文本文档（没有 glob 类型包，与其它模块同一写法）。 */
  private async listFiles(dir: string): Promise<string[]> {
    const glob = runtimeRequire('glob') as {
      sync(pattern: string, options?: Record<string, unknown>): string[];
    };

    try {
      await fs.access(dir);
    } catch {
      throw new Error(`素材目录不存在：${dir}`);
    }

    return glob
      .sync(TEXT_PATTERN, { cwd: dir, absolute: true, windowsPathsNoEscape: true })
      .slice()
      .sort();
  }
}

/** 文件 → docId：相对素材根、统一正斜杠，回答里引用它才可读。 */
function toDocId(rootDir: string, file: string): string {
  return path.relative(rootDir, file).split(path.sep).join('/');
}
