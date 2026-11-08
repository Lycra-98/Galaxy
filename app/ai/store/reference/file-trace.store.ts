import fs from 'fs/promises';
import path from 'path';
import type { TraceStore } from '../store.interface';
import type { RunRecord } from '../../runtime/runtime.types';

/**
 * FileTraceStore —— TraceStore 的**唯一**实现（文件版）。
 *
 * 为什么不做 @Injectable 空壳再派生：
 *   实现只有一份，多一层空壳只会让人以为"还有别的实现"。
 *   store.module 用 useFactory 直接 new 它，路径来自配置。
 *
 * 存储布局：一个 run 一个 JSON
 *   <rootDir>/<runId>.json
 *
 * 为什么不是一个文件装所有 run：
 *   追加写要么整文件重写（越跑越慢），要么用 JSONL（查单个 run 得扫全文件）。
 *   一次运行一个文件：写入是 O(1)，读取是 O(1)，也方便直接 cat 排错。
 *
 * runId 会被拼进路径，因此这里做一次白名单校验 ——
 * 防止调用方传入 `../../etc/passwd` 这类值把文件写到目录外。
 */
export class FileTraceStore implements TraceStore {
  constructor(private readonly rootDir: string) {}

  async save(run: RunRecord): Promise<void> {
    const file = this.fileOf(run.runId);

    await fs.mkdir(this.rootDir, { recursive: true });
    await fs.writeFile(file, JSON.stringify(run, null, 2), 'utf8');
  }

  async load(runId: string): Promise<RunRecord | undefined> {
    const file = this.fileOf(runId);

    try {
      const text = await fs.readFile(file, 'utf8');
      return JSON.parse(text) as RunRecord;
    } catch {
      return undefined;
    }
  }

  /** runId → 文件路径（含越界校验）。 */
  private fileOf(runId: string): string {
    if (!/^[A-Za-z0-9._-]+$/.test(runId)) {
      throw new Error(`非法 runId: ${runId}（只允许字母、数字、点、下划线、短横线）`);
    }

    return path.join(this.rootDir, `${runId}.json`);
  }
}
