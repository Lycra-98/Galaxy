import { ConfigService } from '../../../config/config.service';
import { resolveVectorFixturesPath } from '../../store/internal/load-store-config';
import { DEFAULT_RAG_FIXTURES_DIR } from '../../store/internal/load-store-config';
import path from 'path';
import { createChunker, resolveChunkerUse } from '../chunker';
import type { RagOptions, ResolvedRagOptions } from '../rag.interface';

/** 框架默认值 —— 业务没配时用它，改了这里就是改了所有项目的默认行为。 */
export const RAG_DEFAULTS = {
  chunk: { size: 800, overlap: 100 },
  topK: 5,
  tool: {
    name: 'retrieve',
    description:
      '从私有知识库检索相关片段。回答必须引用返回的 docId 与 text，不要凭印象作答',
  },
};

/**
 * 素材目录（要入库的文档从哪读）。
 *
 * 三级回退，与 trace / vector 的配置纪律一致：
 *   ① ai.store.vector.fixturesPath     —— 与库路径放一起配，最贴近"这个库用什么素材"
 *   ② ai.rag.fixtures.path             —— 放在 RAG 段里，语义更直白
 *   ③ './data/rag'                     —— 都没配时的兜底（相对业务仓根）
 *
 * 注意：框架**不内置任何文档内容**，这里只给目录。
 */
export function resolveRagFixturesPath(configService: ConfigService): string {
  const fromStore = resolveVectorFixturesPath(configService);
  if (fromStore) {
    return fromStore;
  }

  const ai = configService.get<{ rag?: RagOptions }>('ai');
  const fromRag = ai?.rag?.fixtures?.path;

  if (typeof fromRag === 'string' && fromRag.trim() !== '') {
    const trimmed = fromRag.trim();
    return path.isAbsolute(trimmed) ? trimmed : path.resolve(process.cwd(), trimmed);
  }

  return path.resolve(process.cwd(), DEFAULT_RAG_FIXTURES_DIR);
}

/**
 * 把 ai.rag 与框架默认值合并成「全部有值」的配置。
 *
 * 为什么不直接把 ai.rag 拿去用：
 *   调用方到处写 `options.topK ?? 5` 会把默认值散落到各文件里，
 *   改默认值要全仓搜。收在这里合并一次，其它地方只读结果。
 *
 * chunker 的选择也在这里：有 use 就用业务实现（框架默认让位）。
 */
export function resolveRagOptions(configService: ConfigService): ResolvedRagOptions {
  const ai = configService.get<{ rag?: RagOptions }>('ai');
  const rag = ai?.rag;

  const size = positiveInt(rag?.chunk?.size) ?? RAG_DEFAULTS.chunk.size;
  const overlap =
    nonNegativeInt(rag?.chunk?.overlap) ?? RAG_DEFAULTS.chunk.overlap;

  // overlap 必须小于 size，否则窗口不前进（死循环）；这里夹一下并说明
  const safeOverlap = Math.min(overlap, size - 1);

  const toolName = nonEmptyString(rag?.tool?.name) ?? RAG_DEFAULTS.tool.name;
  const toolDescription =
    nonEmptyString(rag?.tool?.description) ?? RAG_DEFAULTS.tool.description;

  const defaultChunker = createChunker({ size, overlap: safeOverlap });
  const chunker = resolveChunkerUse(rag?.chunker?.use, defaultChunker);

  return {
    chunk: { size, overlap: safeOverlap },
    topK: positiveInt(rag?.topK) ?? RAG_DEFAULTS.topK,
    tool: { name: toolName, description: toolDescription },
    chunker,
  };
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}
