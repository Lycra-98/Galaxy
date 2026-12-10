import { ConfigService } from '../../../config/config.service';
import { OpenAIEmbeddings } from '@langchain/openai';
import type { EmbeddingProvider } from '../../contracts';

/**
 * ai.embedding 的配置形状 —— 与 ai.llm 完全一致：default + models。
 * 换向量模型只改 default（或 config.local.js 覆盖），不改调用方。
 */
export interface EmbeddingModelConfig {
  /** 协议；框架内置只认 'openai-compatible'（embeddings 端点）。 */
  provider?: string;
  baseURL?: string;
  model?: string;
  apiKey?: string;
  /** 单次请求最多几条文本，缺省 10。 */
  batchSize?: number;
  /** 单次请求超时，缺省 20s。 */
  timeoutMs?: number;
  /** 失败重试次数（仅网络错误与 429/5xx），缺省 2。 */
  retries?: number;
  headers?: Record<string, string>;
  /** 业务自写实现（类 / 工厂 / 实例）。有 use 就不再要求 apiKey。 */
  use?: unknown;
}

export interface EmbeddingConfig {
  default?: string;
  models?: Record<string, EmbeddingModelConfig>;
}

/**
 * 归一后的向量化出口。
 *
 * 无论底层是 LangChain 的 OpenAIEmbeddings 还是业务 use: 的实现，
 * retriever 只认这一种形状 —— 于是检索侧一条分支都不用加。
 */
export interface ResolvedEmbedder {
  embed(texts: string[]): Promise<number[][]>;
}

/** 配置里出现过的占位密钥，出现即视为「没配」。 */
const PLACEHOLDER_KEYS = new Set(['xxxx', 'sk-your-key-here']);

/**
 * 从 ai.embedding 解析出一个可用的向量化通道。
 *
 * 取值路径：ai.embedding → default → models[名字]。
 * use: 分支优先；否则要求 apiKey（占位值直接报错），再按 provider 分支。
 *
 * @param configService 已合并多层配置的 ConfigService
 * @param modelName     指定模型；不传则用 ai.embedding.default
 */
export function resolveEmbedder(
  configService: ConfigService,
  modelName?: string,
): ResolvedEmbedder {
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

  const { baseURL, model: modelId, headers } = model;

  if (!baseURL) {
    throw new Error(`向量模型 "${name}" 缺少 baseURL`);
  }
  if (!modelId) {
    throw new Error(`向量模型 "${name}" 缺少 model（具体向量模型名）`);
  }

  const embeddings = new OpenAIEmbeddings({
    apiKey,
    model: modelId,
    configuration: {
      baseURL: baseURL.replace(/\/+$/, ''),
      ...(headers ? { defaultHeaders: headers } : {}),
    },
    ...(model.batchSize ? { batchSize: model.batchSize } : {}),
    ...(model.timeoutMs ? { timeout: model.timeoutMs } : {}),
    ...(model.retries !== undefined ? { maxRetries: model.retries } : {}),
  });

  return {
    embed: (texts: string[]) => embeddings.embedDocuments(texts),
  };
}

/** 把 use: 变成可用实现（类 / 工厂 / 实例三种都收）。 */
function instantiateProvided(
  target: unknown,
  modelName: string,
): EmbeddingProvider {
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
