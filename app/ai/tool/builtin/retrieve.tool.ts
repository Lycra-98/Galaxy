import type { RetrieverService } from '../../rag/retriever.service';
import type { ToolDefinition } from '../tool.interface';

/**
 * retrieve —— 内置的检索工具。
 *
 * 与 service-invoke 的区别：
 *   service-invoke 反射调业务 Service（通用逃生口，参数靠模型猜）；
 *   retrieve 是**收口能力**：入参只有 query，取几条由配置决定。
 *
 * 为什么 topK 不开给模型：
 *   让模型决定"取几条"，结果不是漏答案就是撑爆上下文，而且不可解释；
 *   这个旋钮属于知识库配置（ai.rag.topK）。
 *
 * 为什么做成工厂而不是像 service-invoke 那样自己 new：
 *   它需要 RetrieverService（容器托管）与配置里的文案，两者都只能由
 *   ToolModule 在启动时注入进来。声明仍在同一个文件里，保持
 *   「一把工具一个文件、声明与 execute 同处」的纪律。
 */
export function createRetrieveTool(deps: {
  retriever: RetrieverService;
  name: string;
  description: string;
}): ToolDefinition {
  return {
    name: deps.name,
    description: deps.description,
    source: 'builtin',

    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '要检索的问题或关键词',
        },
      },
      required: ['query'],
    },

    async execute(input: unknown): Promise<unknown> {
      const query = readQuery(input);

      const hits = await deps.retriever.retrieve(query);

      return {
        query,
        total: hits.length,
        hits: hits.map((hit) => ({
          docId: hit.docId,
          text: hit.text,
          // 相似度保留三位小数：给模型看，太精确反而无意义
          score: Number(hit.score.toFixed(3)),
        })),
      };
    },
  };
}

function readQuery(input: unknown): string {
  if (typeof input === 'object' && input !== null) {
    const raw = (input as Record<string, unknown>).query;

    if (typeof raw === 'string' && raw.trim() !== '') {
      return raw.trim();
    }
  }

  throw new Error('参数错误：retrieve 需要 query（非空字符串）');
}
