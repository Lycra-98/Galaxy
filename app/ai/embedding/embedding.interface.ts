/**
 * 向量化契约。
 *
 * 与 llm 的分工：
 *   llm        把「问题」变成文字
 *   embedding  把「文本」变成向量（检索用）
 * 两者都是外部服务，都只认一个最小接口，换厂商只换配置与实现。
 */
export interface EmbeddingProvider {
  /** provider 标识，用于日志与配置区分。 */
  readonly name: string;

  /** 批量向量化：入参 n 条文本，出参 n 个向量（顺序一一对应）。 */
  embed(texts: string[]): Promise<number[][]>;
}

/**
 * 单个向量模型的配置 —— 与 LlmModelConfig 同形。
 *
 * provider: 'openai-compatible' 走框架内置实现；
 * use: <业务自己的实现>       走业务自写（类 / 工厂 / 实例），不需要 apiKey。
 *
 * 为什么两种都留：
 *   向量化在测试与离线场景下经常需要一个本地假实现（不联网也能跑 ingest 与检索），
 *   这正是 use: 存在的理由 —— 和 llm 的 mock / local provider 是同一个套路。
 */
export interface EmbeddingModelConfig {
  /** 协议；框架内置只认 'openai-compatible'（/embeddings 端点）。 */
  provider?: string;
  baseURL?: string;
  model?: string;
  apiKey?: string;
  /** 单次请求最多几条文本，缺省 10（各家上限不同，宁可多批几次）。 */
  batchSize?: number;
  /** 单次请求超时，缺省 20s。 */
  timeoutMs?: number;
  /** 失败重试次数（仅对网络错误与 429/5xx），缺省 2。 */
  retries?: number;
  headers?: Record<string, string>;
  /** 业务自写实现（类 / 工厂 / 实例）。有 use 就不再要求 apiKey。 */
  use?: unknown;
}

/**
 * ai.embedding 的形状 —— **与 ai.llm 完全一致**：default + models。
 *
 * 为什么不再用平铺配置：
 *   同一层的两个配置该长同一个样子，否则读代码的人要记两套形状。
 *
 * 那"入库与查询必须同一模型"这条约束怎么保证？
 *   它靠的是**调用方**：RetrieverService 只在检索/入库时各取一次配置，
 *   两侧都不传 model 名，所以永远用 default 那一个。
 *   真要换模型，改 default（或用 config.local.js 覆盖），
 *   而不是让每次请求各传一个 —— 结构上仍然杜绝"入库 A、查询 B"。
 */
export interface EmbeddingConfig {
  /** 选哪个向量模型（改这一行就是换模型 / 换厂商）。 */
  default?: string;
  models?: Record<string, EmbeddingModelConfig>;
}
