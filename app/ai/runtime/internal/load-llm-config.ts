import { ConfigService } from '../../../config/config.service';
import { ChatOpenAI } from '@langchain/openai';
import type { LlmProvider } from '../../contracts';

/**
 * ai.llm 配置的形状 —— 与 demo 的 config.default.js 一一对应。
 *
 * 结构固定为 { default, models }：
 *   default  选哪个模型
 *   models   每个模型一份完整配置，apiKey 就在各自的 model 里
 * 这个形状是合同的一部分，换厂商只改 default 一行。
 */
export interface LlmModelConfig {
  /** 走哪种协议；框架内置只认 'openai-compatible'。 */
  provider?: string;
  baseURL?: string;
  model?: string;
  /** 合并后应拿到真实密钥；占位值会被拒绝。走 use: 时不读这个字段。 */
  apiKey?: string;
  headers?: Record<string, string>;
  /**
   * 业务自写 provider（类 / 工厂函数 / 实例）。
   * 有 use 就不再要求 apiKey、也不看 provider —— 请求怎么发由业务实现决定。
   */
  use?: unknown;
}

export interface LlmConfig {
  default?: string;
  models?: Record<string, LlmModelConfig>;
}

/** 配置里出现过的占位密钥，出现即视为「没配」。 */
const PLACEHOLDER_KEYS = new Set(['xxxx', 'sk-your-key-here']);

/**
 * 解析结果是一个判别联合：
 *   langchain  走 @langchain/openai 的 ChatOpenAI（生产路径）
 *   custom     走业务 use: 给的 LlmProvider（mock / local / 自研）
 *
 * 调用方必须先看 kind 再决定怎么发请求 —— 两条路径的工具协议不同，
 * 不能用一个 if 混着写。
 */
export type ResolvedLlm =
  | { kind: 'langchain'; model: ChatOpenAI }
  | { kind: 'custom'; provider: LlmProvider };

/**
 * 从合并后的配置里解析出一个可用的模型通道。
 *
 * 取值路径完全直给：`ConfigService.get('ai').llm.models[名字]`，
 * 不设任何间接引用（没有 keys 表、没有 apiKeyRef）。
 *
 * @param configService 已合并四层配置的 ConfigService
 * @param modelName 指定模型；不传则用配置里的 default
 */
export function resolveLlm(
  configService: ConfigService,
  modelName?: string,
): ResolvedLlm {
  const ai = configService.get<{ llm?: LlmConfig }>('ai');
  const llm = ai?.llm;

  if (!llm || typeof llm !== 'object') {
    throw new Error('缺少 AI 配置：请在业务的 config 里提供 ai.llm（default + models）');
  }

  const name = modelName || llm.default;
  if (!name) {
    throw new Error('ai.llm.default 未设置：请指定默认模型名，或在请求里显式传 model');
  }

  const models = llm.models ?? {};
  const model = models[name];

  if (!model) {
    const available = Object.keys(models);
    throw new Error(
      `ai.llm.models 里没有 "${name}"。已配置的模型：${
        available.length ? available.join(', ') : '(无)'
      }`,
    );
  }

  /**
   * ── 分支一：业务自写 provider（use:）──
   *
   * 这种形态不需要 apiKey / baseURL —— 怎么连、连不连，都是业务实现自己的事。
   * 框架只负责「实例化并交回」，不窥探内部。
   */
  if (model.use !== undefined && model.use !== null) {
    return { kind: 'custom', provider: instantiateProvided(model.use, name) };
  }

  /**
   * ── 分支二：框架内置的 OpenAI 兼容通道 ──
   *
   * 密钥缺失 / 仍是占位值只在这一条路径上抛错：
   * use: 分支本来就不需要密钥，不能因为「没配 apiKey」把 mock 也拦掉。
   */
  const apiKey = model.apiKey;
  if (!apiKey || PLACEHOLDER_KEYS.has(apiKey)) {
    const hint =
      '请在 config.local.js 里只覆盖 ai.llm.models.<名字>.apiKey（不要重复写 provider / baseURL）';
    throw new Error(`模型 "${name}" 的 apiKey 未配置或仍是占位值。${hint}`);
  }

  if (model.provider !== 'openai-compatible') {
    throw new Error(
      `不支持的 provider "${String(model.provider)}"（模型 "${name}"）。` +
        '内置只支持 openai-compatible；业务自写实现请用 use: 指定',
    );
  }

  const { baseURL, model: modelId, headers } = model;

  if (!baseURL) {
    throw new Error(`模型 "${name}" 缺少 baseURL`);
  }
  if (!modelId) {
    throw new Error(`模型 "${name}" 缺少 model（具体模型名）`);
  }

  return {
    kind: 'langchain',
    model: new ChatOpenAI({
      apiKey,
      model: modelId,
      temperature: 0,
      configuration: {
        // 去尾斜杠：有的兼容服务对 //chat/completions 会 404
        baseURL: baseURL.replace(/\/+$/, ''),
        ...(headers ? { defaultHeaders: headers } : {}),
      },
    }),
  };
}

/**
 * 把配置里的 `use:` 变成可用的 provider。
 *
 * 接受三种写法：
 *   ① 类（构造函数）        → new 出来
 *   ② 已有实例（带 chat）   → 直接用
 *   ③ 工厂函数（返回实例）  → 调用一次
 * 只要最终能拿到带 chat() 的对象即可，框架不要求它继承什么基类。
 */
function instantiateProvided(target: unknown, modelName: string): LlmProvider {
  const usable = (value: unknown): value is LlmProvider =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LlmProvider).chat === 'function';

  if (typeof target === 'function') {
    const Factory = target as new () => unknown;

    let produced: unknown;
    try {
      produced = new Factory();
    } catch {
      produced = (Factory as unknown as () => unknown)();
    }

    if (!usable(produced)) {
      throw new Error(
        `模型 "${modelName}" 的 use: 实例化后没有 chat()，不是可用的 provider`,
      );
    }

    return produced;
  }

  if (usable(target)) {
    return target;
  }

  throw new Error(
    `模型 "${modelName}" 的 use: 不是可用的 provider（应为类、工厂函数或带 chat() 的实例）`,
  );
}
