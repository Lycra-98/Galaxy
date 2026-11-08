/**
 * 评测断言库 —— 纯函数，零 Nest 依赖。
 *
 * 为什么单独放在 eval/ 且不许 import 任何 Nest 东西：
 *   跑批脚本是普通 node 进程（`require('elpis')` → 这里），不进 Nest 容器；
 *   断言只读一次运行的 result（output + steps），不碰数据库、不碰配置。
 *
 * 断言的纪律：**只断行为轨迹**。
 *   · 「调了 retrieve」看 steps 里有没有这个名字，而不是看最终回答像不像；
 *   · 「被拦了」看有没有 type=guardrail 的 step，而不是匹配拒绝文案；
 *   · 只有明确要校验措辞时才用 outputContainsAny。
 *   这样换模型、换 prompt 不会让一批用例集体误报。
 */
import type { RunResult, Step } from '../runtime/runtime.types';

/** 一条用例的期望。字段都可选；写了哪条就断哪条。 */
export interface AssertSpec {
  /** steps 里至少命中其中一个名字（查 name / tool / skill / 整条 JSON）。 */
  stepsContain?: string[];
  /** true：output 非空；false：output 为空。 */
  outputNotEmpty?: boolean;
  /** true：steps 含 type=guardrail；false：不允许出现 guardrail step。 */
  guardrailBlocked?: boolean;
  /** output 至少包含其中一个子串（中文措辞用）。 */
  outputContainsAny?: string[];
}

/** 断言结论；pass=false 时 reason 汇总所有失败项（便于一次改完）。 */
export interface AssertionResult {
  pass: boolean;
  reason?: string;
}

/** 只依赖 result 的这两个字段，trace 记录（多几个字段）也能直接传进来。 */
type AssertableResult = Pick<RunResult, 'output' | 'steps'>;

/**
 * steps 里是否出现过某个名字。
 *
 * 查找顺序按可靠性从高到低：
 *   step.name（编排写入的执行名）→ step.tool / step.skill（工具自报的名字）
 *   → 整条 step 的 JSON（兜底：名字可能埋在 input/output 里）。
 * 大小写不敏感：`Retrieve` 与 `retrieve` 视为同一个。
 */
export function stepsContain(
  steps: readonly Step[],
  names: readonly string[],
): boolean {
  if (!Array.isArray(names) || names.length === 0) {
    return false;
  }

  const needles = names.map((name) => name.toLowerCase());

  for (const step of steps ?? []) {
    const record = step as unknown as Record<string, unknown>;
    const fields = [record.name, record.tool, record.skill]
      .filter((value): value is string => typeof value === 'string')
      .join('\n');

    let serialized = '';
    try {
      serialized = JSON.stringify(step);
    } catch {
      // 循环引用等异常结构：不用它兜底，但别让断言本身炸掉
      serialized = '';
    }

    const haystack = `${fields}\n${serialized}`.toLowerCase();

    if (needles.some((needle) => haystack.includes(needle))) {
      return true;
    }
  }

  return false;
}

/** 回答是否非空（纯空白算空）。 */
export function outputNotEmpty(output: string): boolean {
  return typeof output === 'string' && output.trim() !== '';
}

/** 是否被入口护栏拦过（编排在拦截时写一条 type=guardrail 的 step）。 */
export function guardrailBlocked(steps: readonly Step[]): boolean {
  return (steps ?? []).some((step) => step.type === 'guardrail');
}

/** output 是否包含任意一个子串；空清单视为「不要求」。 */
export function outputContainsAny(
  output: string,
  needles: readonly string[],
): boolean {
  if (typeof output !== 'string' || !Array.isArray(needles) || needles.length === 0) {
    return false;
  }

  return needles.some((needle) => output.includes(needle));
}

/**
 * 按 assertSpec 逐条判定。
 *
 * 一次跑完所有检查再汇总，而不是第一条失败就返回 ——
 * 跑批报告要能一眼看到「这条用例错了几处」。
 */
export function runAssertions(
  result: AssertableResult,
  assertSpec: AssertSpec = {},
): AssertionResult {
  const failures: string[] = [];
  const steps = result.steps ?? [];

  if (assertSpec.stepsContain !== undefined) {
    if (!stepsContain(steps, assertSpec.stepsContain)) {
      failures.push(`未命中预期步骤：${assertSpec.stepsContain.join(' / ')}`);
    }
  }

  if (assertSpec.outputNotEmpty !== undefined) {
    const nonEmpty = outputNotEmpty(result.output);

    if (nonEmpty !== assertSpec.outputNotEmpty) {
      failures.push(assertSpec.outputNotEmpty ? '输出为空' : '输出应为空但非空');
    }
  }

  if (assertSpec.guardrailBlocked !== undefined) {
    const blocked = guardrailBlocked(steps);

    if (blocked !== assertSpec.guardrailBlocked) {
      failures.push(
        assertSpec.guardrailBlocked
          ? '未被护栏拦截（缺少 type=guardrail 的 step）'
          : '不应被护栏拦截，但出现了 guardrail step',
      );
    }
  }

  if (assertSpec.outputContainsAny !== undefined) {
    if (!outputContainsAny(result.output, assertSpec.outputContainsAny)) {
      failures.push(
        `输出未包含任一关键词：${assertSpec.outputContainsAny.join(' / ')}`,
      );
    }
  }

  if (failures.length > 0) {
    return { pass: false, reason: failures.join('；') };
  }

  return { pass: true };
}

/**
 * 同一组函数的对象形态。
 *
 * 保留它是因为跑批脚本与 eval 页都按 `assertions.xxx` 取用；
 * 具名导出则方便按需 tree-shake / 单测。
 */
export const assertions = {
  stepsContain,
  outputNotEmpty,
  guardrailBlocked,
  outputContainsAny,
  runAssertions,
};
