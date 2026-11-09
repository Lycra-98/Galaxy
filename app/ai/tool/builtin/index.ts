import { ConfigService } from '../../../config/config.service';
import { RetrieverService } from '../../rag/retriever.service';
import { resolveRagOptions } from '../../rag/internal/load-rag-config';
import type { BuiltinToolFactory } from '../tool.interface';
import { createRetrieveTool } from './retrieve.tool';

/**
 * 内置工具清单。
 *
 * 目前只剩 retrieve 一把：它需要 RetrieverService 与 ai.rag 的文案，
 * 由 ToolRegistryService 在 onModuleInit 时把 moduleRef 交给工厂，
 * 工厂再从容器里取这两个依赖（ToolModule 已 imports RagModule）。
 *
 * 新增「不依赖业务能力」的内置工具时，仍按原约定在这里加一行。
 */
export const builtinTools: BuiltinToolFactory[] = [
  ({ moduleRef }) => {
    const retriever = moduleRef.get(RetrieverService, { strict: false });
    const configService = moduleRef.get(ConfigService, { strict: false });

    return createRetrieveTool({
      retriever,
      ...pickRagToolMeta(configService),
    });
  },
];

/** 从 ai.rag 取出工具的 name / description，缺省值沿用 rag 层的解析。 */
function pickRagToolMeta(configService: ConfigService): {
  name: string;
  description: string;
} {
  const options = resolveRagOptions(configService);

  return { name: options.tool.name, description: options.tool.description };
}
