import { ConfigService } from '../../../config/config.service';
import type { LlmProvider } from '../llm.interface';
import { OpenAiCompatibleProvider } from '../providers/openai-compatible';

/**
 * ai.llm 配置的形状 —— 与 demo 的 config.default.js 一一对应。
 *
 * 结构固定为 { default, models }：
 *   default  选哪个模型
 *   models   每个模型一份完整配置，apiKey 就在各自的 model 里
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
 * 从合并后的配置里解析出一个可用的 provider。
 *
 * 取值路径完全直给：`ConfigService.get('ai').llm.models[名字].apiKey`，
 * 不设任何间接引用（没有 keys 表、没有 apiKeyRef）。
 *
 * 任何一项缺失都在这里**直接抛错**，而不是带着空配置去发请求 ——
 * 静默发请求的后果是「看起来通了，其实是服务端 401」，排错成本更高。
 *
 * @param configService 已合并四层配置的 ConfigService
 * @param modelName 指定模型；不传则用配置里的 default
 */
export function resolveLlmProvider(
  configService: ConfigService,
  modelName?: string,
): LlmProvider {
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
   * 业务仓在配置里直接给出自己的实现：
   *   mock: { use: MockProvider }
   * 这种形态不需要 apiKey / baseURL —— 怎么连、连不连，都是业务实现自己的事。
   * 框架只负责「实例化并交回」，不窥探内部。
   *
   * 与 provider:'openai-compatible' 的分工：
   *   use:                     业务自写实现，全部走这里
   *   provider:'openai-...'    框架内置那一份协议适配，只留给它
   */
  if (model.use !== undefined && model.use !== null) {
    return instantiateProvided(model.use, name);
  }

  const apiKey = model.apiKey;
  if (!apiKey || PLACEHOLDER_KEYS.has(apiKey)) {
    const hint =
      '请在 config.local.js 里只覆盖 ai.llm.models.<名字>.apiKey（不要重复写 provider / baseURL）';
    throw new Error(`模型 "${name}" 的 apiKey 未配置或仍是占位值。${hint}`);
  }

  const provider = model.provider;
  if (provider === 'openai-compatible') {
    const { baseURL, model: modelId, headers } = model;

    if (!baseURL) {
      throw new Error(`模型 "${name}" 缺少 baseURL`);
    }
    if (!modelId) {
      throw new Error(`模型 "${name}" 缺少 model（具体模型名）`);
    }

    return new OpenAiCompatibleProvider({
      baseURL,
      model: modelId,
      apiKey,
      headers,
    });
  }

  throw new Error(
    `不支持的 provider "${String(provider)}"（模型 "${name}"）。` +
      '内置只支持 openai-compatible；业务自写实现请用 use: 指定',
  );
}

/**
 * 把配置里的 `use:` 变成可用的 provider。
 *
 * 接受三种写法，按宽松到严格：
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

    // 先按类实例化；不需要 new 的工厂函数也兼容（试试无参调用）
    let produced: unknown;
    try {
      produced = new Factory();
    } catch {
      // 直接断言会报 TS2352（两种函数签名不重叠），先过一道 unknown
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
