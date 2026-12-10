import fs from 'fs/promises';
import path from 'path';
import { THREAD_ID_PATTERN } from '../store.interface';
import type {
  MemoryEntry,
  MemoryStore,
  ThreadCheckpoint,
} from '../store.interface';

/**
 * FileMemoryStore —— MemoryStore 的唯一实现（文件版）。
 *
 * 一个线程一个 JSON：<rootDir>/<threadId>.json
 *   { threadId, messages: [{ role, content }], updatedAt }
 *
 * 目录来自 ai.store.memory.path（默认 .elpis/memory）；框架不决定存在哪，
 * 路径由业务配置给。
 *
 * 为什么是「覆盖写」而不是「追加」：
 *   调用方（Orchestrator）已经把历史读出来、拼上本轮问答、按 maxTurns 截断，
 *   再整份写回。存储层只做持久化，不做业务裁剪 ——
 *   否则「窗口多大」会散落到存储实现里，换 Redis 版就得再写一遍。
 *
 * 并发：同一线程的写串成一条 Promise 链，避免两个运行同时收尾时
 * 「后写的用旧历史覆盖先写的」。不同线程互不影响。
 */
export class FileMemoryStore implements MemoryStore {
  /** 每个线程一条串行链；值用 catch 吞掉失败，防止一个坏请求卡死后续写入。 */
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly rootDir: string) {}

  async save(checkpoint: ThreadCheckpoint): Promise<void> {
    const file = this.fileOf(checkpoint.threadId);

    await this.withLock(checkpoint.threadId, async () => {
      await fs.mkdir(this.rootDir, { recursive: true });

      // 原子写：先写临时文件再 rename，避免进程中途退出留下半个 JSON
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      const payload: ThreadCheckpoint = {
        threadId: checkpoint.threadId,
        messages: checkpoint.messages,
        updatedAt: checkpoint.updatedAt,
      };

      await fs.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');

      try {
        await fs.rename(tmp, file);
      } catch (error) {
        await fs.rm(tmp, { force: true });
        throw error;
      }
    });
  }

  async load(threadId: string): Promise<ThreadCheckpoint | null> {
    const file = this.fileOf(threadId);

    let text: string;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }

      throw error;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(
        `线程文件损坏: ${file}（${(error as Error).message}）`,
      );
    }

    const record =
      parsed && typeof parsed === 'object'
        ? (parsed as Partial<ThreadCheckpoint>)
        : {};

    return {
      threadId,
      messages: Array.isArray(record.messages)
        ? record.messages.filter(isMemoryEntry)
        : [],
      updatedAt:
        typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
          ? record.updatedAt
          : 0,
    };
  }

  async delete(threadId: string): Promise<void> {
    const file = this.fileOf(threadId);

    await fs.rm(file, { force: true });
  }

  // ── 内部 ──────────────────────────────────────────────────────────────

  /** 把同一线程的写排成一条链，后一个操作总能看到前一个的结果。 */
  private withLock<T>(threadId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(threadId) ?? Promise.resolve();
    const current = previous.then(task, task);

    this.queues.set(
      threadId,
      current.catch(() => undefined),
    );

    return current;
  }

  /** threadId → 文件路径（含越界校验，与 FileTraceStore 同一纪律）。 */
  private fileOf(threadId: string): string {
    if (!THREAD_ID_PATTERN.test(threadId)) {
      throw new Error(
        `非法 threadId: ${threadId}（只允许字母、数字、点、下划线、短横线，且不以符号开头）`,
      );
    }

    return path.join(this.rootDir, `${threadId}.json`);
  }
}

/** 文件里混进非法条目时跳过，而不是让整个线程读不出来。 */
function isMemoryEntry(value: unknown): value is MemoryEntry {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const entry = value as { role?: unknown; content?: unknown };

  return (
    (entry.role === 'user' || entry.role === 'assistant') &&
    typeof entry.content === 'string'
  );
}
