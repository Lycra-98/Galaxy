import type { RunRecord } from '../runtime/runtime.types';

/**
 * 存储契约 —— 框架保持无状态的关键。
 *
 * Trace / 记忆 / 向量索引一律通过这三个接口读写；
 * 具体实现与存放路径由业务注入（或由 store.module 用配置绑定）。
 */
export interface TraceStore {
  /** 保存（或覆盖）一次运行的完整记录。 */
  save(run: RunRecord): Promise<void>;

  /** 按 runId 取回；不存在返回 undefined。 */
  load(runId: string): Promise<RunRecord | undefined>;
}

/**
 * 线程记忆里的一条消息。
 *
 * 只收 user / assistant 两种角色：
 *   tool_calls 与 role=tool 是**单次运行内部**的协议，跨轮重放没有意义
 *   （工具结果已经体现在最终回答里）。只留干净的问答，下一次规划
 *   才不会被上一轮的工具调用细节误导。
 */
export interface MemoryEntry {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * 一条线程的检查点（也是线程的完整落盘内容）。
 *
 * 一个线程一档案，每次运行结束覆盖写：
 *   messages  按时间顺序的 user / assistant 消息（已按 maxTurns 截断）
 *   updatedAt 最后一次写入的毫秒时间戳
 *
 * 为什么不要 round / status / steps：
 *   那些属于一次运行（Trace 管），线程只关心"聊过什么"。
 *   把运行状态塞进记忆，重启后读到的就是过期快照，反而误导。
 */
export interface ThreadCheckpoint {
  threadId: string;
  messages: MemoryEntry[];
  updatedAt: number;
}

/**
 * 记忆（线程）存储。
 *
 * 与 Trace 是同一层抽象，但语义不同：
 *   Trace  一次运行一个文件，写完不再改（审计 / 回放）；
 *   Memory 一个线程一个档案，**覆盖**（下一次读到的就是最新问答）。
 *
 * 具体存在哪（文件 / Redis / 数据库）由实现决定，框架只认这三个方法。
 */
export interface MemoryStore {
  /** 覆盖写一个线程的检查点。 */
  save(checkpoint: ThreadCheckpoint): Promise<void>;

  /** 取一个线程的检查点；不存在返回 null。 */
  load(threadId: string): Promise<ThreadCheckpoint | null>;

  /** 删除一个线程（可选能力；文件版实现它，便于清理测试数据）。 */
  delete?(threadId: string): Promise<void>;
}

/** 向量库里的一个片段。embedding 与 text 必须来自同一份原文。 */
export interface VectorRecord {
  id: string;
  /** 来源文档标识（通常是有意义的相对路径，便于回答时引用）。 */
  docId: string;
  text: string;
  embedding: number[];
  meta?: Record<string, unknown>;
}

/** 一次检索命中。score 为 0~1 的相似度（越大越相近）。 */
export interface VectorHit {
  id: string;
  docId: string;
  text: string;
  score: number;
  meta?: Record<string, unknown>;
}

/**
 * 向量库。
 *
 * 为什么 upsert 收「记录数组」而不是 (collection, items)：
 *   检索是按业务仓库整体进行的（一个知识库一个库），
 *   没有多租户需求时再套一层 collection 只会让调用方多传一个无用参数。
 *   将来要分库，加 profile/collection 字段比现在补参数更清楚。
 */
export interface VectorStore {
  /** 按 id 覆盖写入；id 不存在则新增。 */
  upsert(records: VectorRecord[]): Promise<void>;

  /** 取与 embedding 最相近的 topK 条。 */
  query(embedding: number[], topK: number): Promise<VectorHit[]>;
}

/**
 * threadId 的白名单 —— 会被拼进文件路径，必须先挡住 `../` 这类值。
 *
 * 放在接口层而不是某个实现里：ThreadService（入口校验）与
 * FileMemoryStore（落盘前再校验一次）必须用同一条规则。
 */
export const THREAD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * 注入令牌。
 *
 * 接口在 TypeScript 里编译后不存在，没法当注入令牌；用 Symbol 可以让
 * 「谁实现了它」完全由 store.module 的绑定决定 —— 换驱动只改那一处。
 */
export const TRACE_STORE = Symbol('TRACE_STORE');
export const MEMORY_STORE = Symbol('MEMORY_STORE');
export const VECTOR_STORE = Symbol('VECTOR_STORE');
