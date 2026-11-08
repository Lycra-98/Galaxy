/**
 * 护栏契约 —— 规则由业务仓提供，框架只负责执行与记录。
 *
 * 为什么规则不写在框架里：
 *   「删除所有数据库」「rm -rf」这类词表与具体业务、部署环境强相关，
 *   写进框架等于把某一家业务的安全策略变成所有项目的默认值。
 *   demo 在 config.default.js 的 ai.guardrail 下注入，换项目只改配置。
 */

/** 业务注入的规则集（`ai.guardrail.rules`）。 */
export interface GuardrailRuleSet {
  /** 命中任一子串即拦截（大小写不敏感）。 */
  blockedKeywords?: string[];
  /** 命中任一正则即拦截（编译失败的那条会被忽略并记 warn）。 */
  blockedPatterns?: string[];
}

/** 一次输入检查的结论。safe=false 时 reason 说明命中了哪条规则。 */
export interface GuardrailCheckResult {
  safe: boolean;
  reason?: string;
}
