import { Inject, Injectable, Logger } from '@nestjs/common';
import { TRACE_STORE } from '../store/store.interface';
import type { TraceStore } from '../store/store.interface';
import type { RunRecord, Step, StepType } from '../runtime/runtime.types';

/**
 * TraceService —— 记录一次运行发生了什么。
 *
 * 定位：**旁路**。它只负责"写下来"，绝不参与决策：
 *   · 编排器不读 trace 决定下一步；
 *   · 落盘失败也不该让运行失败（记 warn，继续跑）。
 *   这条纪律很重要 —— 一旦 trace 变成决策输入，回放与重跑就不再等价。
 *
 * 落盘交给 TraceStore（接口），具体实现由 store.module 绑定 token 决定。
 */
@Injectable()
export class TraceService {
  private readonly logger = new Logger(TraceService.name);

  constructor(@Inject(TRACE_STORE) private readonly store: TraceStore) {}

  /** 开一次运行：拿到一个可逐步追加的记录对象（此时还不落盘）。 */
  createRun(init: {
    runId: string;
    agent: string;
    input: string;
    threadId: string;
  }): RunRecord {
    return {
      runId: init.runId,
      threadId: init.threadId,
      agent: init.agent,
      input: init.input,
      output: '',
      steps: [],
      status: 'running',
      startedAt: new Date().toISOString(),
    };
  }

  /**
   * 追加一步。
   *
   * index 自增、at 打时间戳都在这里做，调用方只描述"发生了什么"。
   */
  addStep(record: RunRecord, step: Omit<Step, 'index' | 'at'> & { type: StepType }): Step {
    const full: Step = {
      index: record.steps.length + 1,
      at: new Date().toISOString(),
      ...step,
    };

    record.steps.push(full);
    return full;
  }

  /** 收尾并落盘。失败只 warn —— trace 不能反过来拖垮运行。 */
  async finish(
    record: RunRecord,
    status: RunRecord['status'],
    output: string,
    error?: string,
  ): Promise<void> {
    record.status = status;
    record.output = output;
    record.endedAt = new Date().toISOString();

    if (error) {
      record.error = error;
    }

    await this.save(record);
  }

  /** 落盘（单独暴露，便于手工补存）。 */
  async save(record: RunRecord): Promise<void> {
    try {
      await this.store.save(record);
    } catch (error) {
      this.logger.warn(
        `trace 落盘失败（runId=${record.runId}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** 按 runId 取回记录；不存在返回 undefined。 */
  async load(runId: string): Promise<RunRecord | undefined> {
    return this.store.load(runId);
  }
}
