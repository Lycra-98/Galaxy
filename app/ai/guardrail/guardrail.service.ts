import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '../../config/config.service';
import { loadGuardrailRules } from './internal/load-guardrail-config';
import type { GuardrailCheckResult } from './guardrail.interface';

/** 编译后的正则规则；source 原样保留在 reason 里，方便定位是哪条配置。 */
interface CompiledPattern {
  source: string;
  regex: RegExp;
}

/**
 * GuardrailService —— 输入护栏。
 *
 * 规则在构造时读一次（配置是启动期确定的），检查本身是纯匹配：
 *   · blockedKeywords：大小写不敏感的子串命中；
 *   · blockedPatterns：大小写不敏感的正则（无效正则忽略 + warn，不让一条坏配置拖垮服务）。
 *
 * 只认配置，不认环境：没有 `if (dev) skip guardrail`。
 * 被拦之后由 Orchestrator 写一条 type=guardrail 的 step 并落 trace，
 * 本服务不碰 Trace / LlmGateway —— 它只回答「安全 / 不安全」。
 */
@Injectable()
export class GuardrailService {
  private readonly logger = new Logger(GuardrailService.name);

  private readonly keywords: string[];

  private readonly patterns: CompiledPattern[];

  constructor(configService: ConfigService) {
    const rules = loadGuardrailRules(configService);

    this.keywords = rules.blockedKeywords ?? [];
    this.patterns = [];

    for (const source of rules.blockedPatterns ?? []) {
      try {
        this.patterns.push({ source, regex: new RegExp(source, 'i') });
      } catch (error) {
        this.logger.warn(
          `护栏正则无效，已忽略：${source}（${
            error instanceof Error ? error.message : String(error)
          }）`,
        );
      }
    }

    this.logger.log(
      `护栏规则：关键词 ${this.keywords.length} 条，正则 ${this.patterns.length} 条`,
    );
  }

  /** 检查用户输入；safe=false 时 reason 指出命中的规则。 */
  check(input: string): GuardrailCheckResult {
    if (typeof input !== 'string' || input.trim() === '') {
      return { safe: true };
    }

    const normalized = input.toLowerCase();

    for (const keyword of this.keywords) {
      if (normalized.includes(keyword.toLowerCase())) {
        return { safe: false, reason: `命中禁止关键词：${keyword}` };
      }
    }

    for (const { source, regex } of this.patterns) {
      if (regex.test(input)) {
        return { safe: false, reason: `命中禁止模式：${source}` };
      }
    }

    return { safe: true };
  }
}
