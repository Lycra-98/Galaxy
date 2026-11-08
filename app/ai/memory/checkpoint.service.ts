import { Inject, Injectable } from '@nestjs/common';
import { MEMORY_STORE } from '../store/store.interface';
import type { MemoryStore, ThreadCheckpoint } from '../store/store.interface';

/**
 * CheckpointService —— 线程检查点的读写入口。
 *
 * 只做两件事：把 ThreadService 组装好的检查点存下去、按 threadId 取回来。
 * 存储形态完全由 MemoryStore 决定（文件 / Redis / 数据库），
 * 编排层不知道也不关心。
 *
 * 只存对话 turns，**不存 steps** —— steps 属于一次运行的 Trace；
 * 记忆里放运行细节，重启后拼出来的上下文就会被上一次的工具调用污染。
 */
@Injectable()
export class CheckpointService {
  constructor(@Inject(MEMORY_STORE) private readonly store: MemoryStore) {}

  /** 取线程检查点；不存在返回 null（不是错误）。 */
  async load(threadId: string): Promise<ThreadCheckpoint | null> {
    return this.store.load(threadId);
  }

  /** 覆盖写线程检查点。 */
  async save(checkpoint: ThreadCheckpoint): Promise<void> {
    await this.store.save(checkpoint);
  }
}
