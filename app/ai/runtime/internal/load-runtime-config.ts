import { ConfigService } from '../../../config/config.service';

/**
 * 循环上限的默认值。
 *
 * 与 runtime/runtime.types.ts 里的 MAX_ITERATIONS 保持一致 ——
 * 那个常量是 T5 自研 while 的教材参数，这里读的是同一语义的配置项。
 */
export const DEFAULT_MAX_ITERATIONS = 5;

/**
 * 解析 LangGraph 编排的循环上限。
 *
 * 只做一件事：把 ai.runtime.maxIterations 变成一个可用的正整数。
 *   · 没配 / 不是数字 / 非有限值 / <= 0 → 5
 *   · 否则向下取整（避免 3.7 这种值让轮次计数永远差一点）
 *
 * 口径：N 是「带工具的模型调用」上限；撞到上限后还会多一次禁用工具的
 * 收尾调用（不超过 N+1 次模型调用），用于把已有观察总结成答案。
 *
 * 为什么缺省必须回落到 5，而不是「不配就不限」：
 *   不设上限意味着模型可以无限调用工具，一次请求就能把额度烧穿；
 *   默认值必须是安全带，而不是油门。
 *
 * 这里不解析 engine —— HTTP 生产路径固定走 LangGraph，
 * 不提供第二套可切换入口。
 */
export function resolveMaxIterations(configService: ConfigService): number {
  const ai = configService.get<{ runtime?: { maxIterations?: unknown } }>('ai');
  const raw = ai?.runtime?.maxIterations;

  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_MAX_ITERATIONS;
  }

  return Math.trunc(raw);
}
