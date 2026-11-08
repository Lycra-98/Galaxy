import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ConfigService } from '../../config/config.service';
import { THREAD_ID_PATTERN } from '../store/store.interface';
import type { MemoryEntry, ThreadCheckpoint } from '../store/store.interface';
import type { LlmMessage } from '../llm/llm.interface';
import { resolveMemoryMaxTurns } from './internal/load-memory-config';

/**
 * ThreadService —— 线程（会话）的身份、窗口与拼装。
 *
 * 它只做四件事：
 *   1. 决定这一次运行属于哪个 threadId（没给就新建一个）；
 *   2. 把历史裁到窗口内；
 *   3. 把历史拼成模型能吃的 messages；
 *   4. 把本轮问答追加成新的检查点（纯数据，不落盘）。
 *
 * 落盘由 CheckpointService 走 MemoryStore；本类不碰存储，也不缓存 ——
 * 历史每次都从盘上读，所以「重启服务后同 threadId 上下文仍在」才可信。
 */
@Injectable()
export class ThreadService {
  private readonly logger = new Logger(ThreadService.name);

  constructor(private readonly configService: ConfigService) {}

  /** 新建一个线程标识（UUID）。 */
  createThread(): string {
    return randomUUID();
  }

  /**
   * 归一化外部传入的 threadId：空 → 新建；非法 → 抛错（由控制器转 442）。
   *
   * 已有的 id **原样返回**，绝不覆盖 —— 客户端靠它找回上一轮的上下文。
   */
  ensureThread(threadId?: string): string {
    const value = typeof threadId === 'string' ? threadId.trim() : '';

    if (value === '') {
      return this.createThread();
    }

    if (!THREAD_ID_PATTERN.test(value)) {
      throw new Error(
        `threadId 不合法: ${value}（只允许字母、数字、点、下划线、短横线，且不以符号开头，最长 64）`,
      );
    }

    return value;
  }

  /**
   * 历史 → 模型消息。
   *
   * 只还原 user / assistant，不带 tool_calls：
   *   上一轮的工具调用属于那一次运行，跨轮重放会让模型以为工具结果还新鲜；
   *   而最终回答已经包含了工具查到的信息。
   */
  buildContextMessages(checkpoint: ThreadCheckpoint): LlmMessage[] {
    return checkpoint.messages
      .filter((entry) => entry.role === 'user' || entry.role === 'assistant')
      .map((entry) => ({ role: entry.role, content: entry.content }));
  }

  /**
   * 滑动窗口：只保留最近 N 条消息。
   *
   * N = 入参 ?? ai.store.memory.maxTurns（框架默认 20）。
   * N 数的是**消息条数**：一条 user、一条 assistant 各算 1。
   * 明确禁止「没配就不截断」—— 窗口必须有上界。
   */
  truncate(messages: MemoryEntry[], maxTurns?: number): MemoryEntry[] {
    const limit =
      typeof maxTurns === 'number' && Number.isFinite(maxTurns) && maxTurns > 0
        ? Math.floor(maxTurns)
        : resolveMemoryMaxTurns(this.configService);

    if (messages.length <= limit) {
      return messages;
    }

    this.logger.debug(
      `线程历史 ${messages.length} 条，按 maxTurns=${limit} 截断到最近 ${limit} 条`,
    );

    return messages.slice(-limit);
  }

  /** 把本轮问答追加成一个新的检查点（不修改入参）。 */
  appendTurn(
    checkpoint: ThreadCheckpoint,
    user: string,
    assistant: string,
  ): ThreadCheckpoint {
    return {
      threadId: checkpoint.threadId,
      messages: [
        ...checkpoint.messages,
        { role: 'user', content: user },
        { role: 'assistant', content: assistant },
      ],
      updatedAt: Date.now(),
    };
  }
}
