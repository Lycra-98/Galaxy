/**
 * RAG 的业务可覆盖契约。
 *
 * 框架只定「怎么切、切多大、取几条」的**形状**与默认值；
 * 真正的参数、文案、甚至切分算法都可以由业务配置覆盖。
 */

/** 一个片段。index 由切分器给，retriever 用 `${docId}#${index}` 生成记录 id。 */
export interface Chunk {
  index: number;
  text: string;
  meta?: Record<string, unknown>;
}

/**
 * 切分器契约（业务可实现后通过 ai.rag.chunker.use 注入）。
 *
 * 为什么参数不放进方法签名：
 *   切分粒度属于「知识库级配置」，不该由每次调用方决定 ——
 *   同一份索引必须用同一套粒度切，否则检索质量无解释性。
 */
export interface Chunker {
  chunk(text: string, meta?: Record<string, unknown>): Chunk[];
}

/**
 * ai.rag 的形状（业务可只写要覆盖的字段）。
 *
 * 注意 topK **不在** retrieve 工具的 inputSchema 里：
 *   让模型自己决定取几条，会出现"取 1 条漏答案 / 取 100 条撑爆上下文"，
 *   这个旋钮必须留在配置里。
 */
export interface RagOptions {
  chunk?: { size?: number; overlap?: number };
  topK?: number;
  tool?: { name?: string; description?: string };
  chunker?: { use?: unknown };
  fixtures?: { path?: string };
}

/** 合并默认值之后的结果：全部字段都有值，调用方不需要再判空。 */
export interface ResolvedRagOptions {
  chunk: { size: number; overlap: number };
  topK: number;
  tool: { name: string; description: string };
  /** 选好的切分器（框架默认或业务 use）。 */
  chunker: Chunker;
}
