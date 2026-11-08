import { ConfigService } from '../../../config/config.service';
import { OpenAiCompatibleEmbedding } from '../providers/openai-compatible';
import type {
  EmbeddingConfig,
  EmbeddingModelConfig,
  EmbeddingProvider,
} from '../embedding.interface';

/** 配置里出现过的占位密钥，出现即视为「没配」。 */
const PLACEHOLDER_KEYS = new Set(['xxxx', 'sk-your-key-here']);

/**
 * 从 ai.embedding 解析出一个可用的向量化 provider。
 *
 * 逐条对齐 llm/internal/load-llm-config.ts：
 *   · 取 ai.embedding → default → models[名字]；
 *   · **use: 分支优先**（业务自写实现，不要求 apiKey、不看 provider）；
 *   · 否则要求 apiKey，且占位值直接报错（不带着空密钥发请求）；
 *   · 最后按 provider 分支，只认 openai-compatible。
 *
 * 任何一项缺失都**直接抛错**，不静默降级 —— 向量服务没有"本地兜底"，
 * 静默降级只会让检索返回空结果，比启动就报错难查得多。
 *
 * @param configService 已合并多层配置的 ConfigService
 * @param modelName     指定模型；不传则用 ai.embedding.default
 */
export function resolveEmbeddingProvider(
  configService: ConfigService,
  modelName?: string,
): EmbeddingProvider {
  const ai = configService.get<{ embedding?: EmbeddingConfig }>('ai');
  const embedding = ai?.embedding;

  if (!embedding || typeof embedding !== 'object') {
    throw new Error(
      '缺少向量化配置：请在业务的 config 里提供 ai.embedding（default + models）',
    );
  }

  const name = modelName || embedding.default;
  if (!name) {
    throw new Error(
      'ai.embedding.default 未设置：请指定默认向量模型名，或在调用时显式传 model',
    );
  }

  const models = embedding.models ?? {};
  const model = models[name];

  if (!model) {
    const available = Object.keys(models);
    throw new Error(
      `ai.embedding.models 里没有 "${name}"。已配置的模型：${
        available.length ? available.join(', ') : '(无)'
      }`,
    );
  }

  // ── 分支一：业务自写实现 ──
  if (model.use !== undefined && model.use !== null) {
    return instantiateProvided(model.use, name);
  }

  const apiKey = model.apiKey;
  if (!apiKey || PLACEHOLDER_KEYS.has(apiKey)) {
    throw new Error(
      `向量模型 "${name}" 的 apiKey 未配置或仍是占位值。` +
        '请在 config.local.js 里只覆盖 ai.embedding.models.<名字>.apiKey',
    );
  }

  const provider = model.provider ?? 'openai-compatible';

  if (provider !== 'openai-compatible') {
    throw new Error(
      `不支持的向量化 provider "${String(provider)}"（模型 "${name}"）。` +
        '内置只支持 openai-compatible；业务自写实现请用 use: 指定',
    );
  }

  const { baseURL, model: modelId } = model;

  if (!baseURL) {
    throw new Error(`向量模型 "${name}" 缺少 baseURL`);
  }
  if (!modelId) {
    throw new Error(`向量模型 "${name}" 缺少 model（具体向量模型名）`);
  }

  return new OpenAiCompatibleEmbedding({
    baseURL,
    model: modelId,
    apiKey,
    batchSize: model.batchSize,
    timeoutMs: model.timeoutMs,
    retries: model.retries,
    headers: model.headers,
  });
}

/** 把 use: 变成可用 provider（类 / 工厂 / 实例三种都收）。 */
function instantiateProvided(target: unknown, modelName: string): EmbeddingProvider {
  const usable = (value: unknown): value is EmbeddingProvider =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as EmbeddingProvider).embed === 'function';

  if (typeof target === 'function') {
    let produced: unknown;

    try {
      produced = new (target as new () => unknown)();
    } catch {
      produced = (target as unknown as () => unknown)();
    }

    if (!usable(produced)) {
      throw new Error(
        `向量模型 "${modelName}" 的 use: 实例化后没有 embed()，不是可用的 provider`,
      );
    }

    return produced;
  }

  if (usable(target)) {
    return target;
  }

  throw new Error(
    `向量模型 "${modelName}" 的 use: 不是可用的 provider（应为类、工厂函数或带 embed() 的实例）`,
  );
}
