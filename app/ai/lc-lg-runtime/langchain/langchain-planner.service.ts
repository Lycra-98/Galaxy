import { Injectable } from '@nestjs/common';
import { ConfigService } from '../../../config/config.service';
import { ChatOpenAI } from '@langchain/openai';
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { LlmMessage } from '../../llm/llm.interface';
import type { PlanResult } from '../../runtime/runtime.types';
import type { ToolKinds } from './skill-tool.adapter';

/** ai.llm.models 里 LangChain 需要的最小字段集。 */
interface LangChainModelConfig {
  baseURL?: string;
  model?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  use?: unknown;
}

interface LangChainLlmConfig {
  default?: string;
  models?: Record<string, LangChainModelConfig>;
}

/**
 * LangChain Planner —— 用 LangChain 的 ChatModel + bindTools 做一次决策。
 *
 * 与 T5 自研 PlannerService 的关系：
 *   两者产出同一种 PlanResult，编排层不关心是谁算出来的；
 *   区别只在「工具协议怎么发给模型」——这里交给 LangChain 的 bindTools，
 *   不再手写 OpenAI tools 数组与 tool_calls 解析。
 *
 * 刻意不复用 runtime/planner.service.ts：
 *   那一份是教材（讲清协议细节），这一份是生产路径（交给框架）。
 *   合并会让「对照教学」失去意义，也会把两套依赖重新耦在一起。
 */
@Injectable()
export class LangChainPlannerService {
  constructor(private readonly configService: ConfigService) {}

  /**
   * 让模型决定下一步。
   *
   * 只有两种结局：
   *   tool_calls 非空 → action = skill / tool（按注册表判定）
   *   否则            → action = final，content 即回答
   *
   * 不做「从文本里抠 JSON」的兜底：LangChain 的 bindTools 已经把
   * 结构化调用做成主路径；弱模型请换 provider，而不是在编排层猜文本。
   */
  async plan(params: {
    messages: LlmMessage[];
    tools: StructuredToolInterface[];
    kinds: ToolKinds;
    model?: string;
  }): Promise<PlanResult> {
    const model = this.createModel(params.model);
    const runnable = params.tools.length
      ? model.bindTools(params.tools)
      : model;

    const response = await runnable.invoke(
      params.messages.map(toLangChainMessage),
    );

    const content = extractText(response.content);
    const call = response.tool_calls?.[0];

    if (call) {
      return {
        action: params.kinds.get(call.name) ?? 'tool',
        response: content,
        name: call.name,
        // LangChain 已经把 arguments 解析成对象；原样交给 executor。
        input: call.args,
        toolCallId: call.id,
        detail: params.kinds.has(call.name)
          ? undefined
          : `模型请求了未注册的能力: ${call.name}`,
      };
    }

    return { action: 'final', response: content };
  }

  /**
   * 按「每次调用都读一次配置」构造 ChatOpenAI。
   *
   * 与 LlmGateway 的取值口径一致：默认模型来自 ai.llm.default，
   * 密钥与 baseURL 来自对应 models.<名字>。配置改了下一轮就生效，
   * 不在构造期缓存 —— 换厂商仍然只改一行。
   */
  private createModel(modelName?: string): ChatOpenAI {
    const ai = this.configService.get<{ llm?: LangChainLlmConfig }>('ai');
    const llm = ai?.llm;

    if (!llm || typeof llm !== 'object') {
      throw new Error(
        '缺少 AI 配置：LangChain Planner 需要 ai.llm（default + models）',
      );
    }

    const name = modelName || llm.default;

    if (!name) {
      throw new Error('ai.llm.default 未设置：LangChain Planner 无法选择模型');
    }

    const config = llm.models?.[name];

    if (!config) {
      const available = Object.keys(llm.models ?? {});
      throw new Error(
        `ai.llm.models 里没有 "${name}"。已配置的模型：${
          available.length ? available.join(', ') : '(无)'
        }`,
      );
    }

    /**
     * use: 是业务自写 provider 的入口，可能是完全不同的协议（mock / 本地模型）。
     * LangChain 的 ChatOpenAI 只会说 OpenAI 协议，硬套会把配置错误
     * 伪装成一次网络失败 —— 所以在构造前就明确拒绝。
     */
    if (config.use !== undefined && config.use !== null) {
      throw new Error(
        `模型 "${name}" 使用业务自写 provider（use:），` +
          'LangChain Planner 需要 openai-compatible 的 baseURL / apiKey / model 配置',
      );
    }

    if (!config.apiKey) {
      throw new Error(
        `模型 "${name}" 的 apiKey 未配置。请在 config.local.js 里覆盖 ai.llm.models.${name}.apiKey`,
      );
    }

    if (!config.baseURL) {
      throw new Error(`模型 "${name}" 缺少 baseURL`);
    }

    if (!config.model) {
      throw new Error(`模型 "${name}" 缺少 model（具体模型名）`);
    }

    return new ChatOpenAI({
      apiKey: config.apiKey,
      model: config.model,
      temperature: 0,
      configuration: {
        baseURL: config.baseURL,
        ...(config.headers ? { defaultHeaders: config.headers } : {}),
      },
    });
  }
}

/** LlmMessage → LangChain BaseMessage。tool 调用必须保持 id 配对。 */
function toLangChainMessage(message: LlmMessage): BaseMessage {
  if (message.role === 'system') {
    return new SystemMessage(message.content);
  }

  if (message.role === 'user') {
    return new HumanMessage(message.content);
  }

  if (message.role === 'assistant') {
    return new AIMessage({
      content: message.content,
      tool_calls: (message.toolCalls ?? []).map((call) => ({
        id: call.id,
        name: call.name,
        args: parseArguments(call.arguments),
        type: 'tool_call' as const,
      })),
    });
  }

  return new ToolMessage({
    content: message.content,
    // 协议要求回填 id；理论上不会走到空值，兜底避免上游直接报 400
    tool_call_id: message.toolCallId ?? 'unknown_tool_call',
  });
}

/** 参数串 → 对象；与 T5 一样，坏 JSON 原样交出去让执行层报错。 */
function parseArguments(raw: string): Record<string, unknown> {
  const text = raw.trim();

  if (text === '') {
    return {};
  }

  try {
    const parsed = JSON.parse(text) as unknown;

    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return { raw };
  }
}

/** AIMessage.content 可能是字符串，也可能是内容块数组。 */
function extractText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === 'string') {
          return block;
        }

        if (
          typeof block === 'object' &&
          block !== null &&
          typeof (block as { text?: unknown }).text === 'string'
        ) {
          return (block as { text: string }).text;
        }

        return '';
      })
      .join('');
  }

  return '';
}
