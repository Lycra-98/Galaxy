import { ConfigService } from '../../../config/config.service';
import type { GuardrailRuleSet } from '../guardrail.interface';

/**
 * 从配置里取护栏规则。
 *
 * 支持两种写法（同形纪律：规则是一个整体，不拆成多份配置文件）：
 *
 *   ai.guardrail = { rules: { blockedKeywords: [...], blockedPatterns: [...] } }
 *   ai.guardrail = { blockedKeywords: [...], blockedPatterns: [...] }
 *
 * 前者给业务留了放其它开关（例如 rejectMessage）的位置，后者更短；
 * 两种都接受，避免为了一个层级差异让 demo 改结构。
 *
 * 禁止 guardrail.config.js / guardrail.rules.js —— 配置只走 ConfigService，
 * 这样 local 只覆盖一个 key 时不会丢掉整份规则（深合并）。
 */
export function loadGuardrailRules(configService: ConfigService): GuardrailRuleSet {
  const ai = configService.get<Record<string, unknown>>('ai');
  const guardrail = isRecord(ai?.guardrail) ? ai.guardrail : {};

  // 有 rules 就收在 rules 下，没有就认为规则直接写在 ai.guardrail 上
  const rules = isRecord(guardrail.rules) ? guardrail.rules : guardrail;

  return {
    blockedKeywords: toStringArray(rules.blockedKeywords),
    blockedPatterns: toStringArray(rules.blockedPatterns),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 只接受字符串数组；去空白、丢空串，避免配置里多一个空行就拦截所有输入。 */
function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}
