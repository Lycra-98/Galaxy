import { Injectable } from '@nestjs/common';
import { LlmGateway } from '../llm/llm.gateway';
import type { LlmMessage } from '../llm/llm.interface';
import type { PlanAction, PlanResult } from './runtime.types';

/** 名字 → 类别。用来判断模型点的是技能还是工具（两者执行入口不同）。 */
export type ToolKinds = Map<string, Exclude<PlanAction, 'final'>>;

/**
 * PlannerService —— 让模型决定「下一步做什么」。
 *
 * 两条路径：
 *   主路径：LlmGateway 的 tool_calls（function calling，结构化、可靠）
 *   兜底：  模型不支持工具协议时，从它输出的文本里抠出计划 JSON
 *
 * 兜底为什么必须有：
 *   兼容协议的服务对 tools 支持参差不齐；本地小模型几乎都不支持。
 *   没有兜底，换一个模型整个编排就瘫痪 —— 而这正是本框架要避免的耦合。
 */
@Injectable()
export class PlannerService {
  constructor(private readonly llmGateway: LlmGateway) {}

  async plan(params: {
    messages: LlmMessage[];
    tools: unknown[];
    kinds: ToolKinds;
    model?: string;
  }): Promise<PlanResult> {
    const message = await this.llmGateway.chatRaw(params.messages, {
      model: params.model,
      tools: params.tools,
    });

    // ── 主路径：结构化 tool_calls ──
    const toolCall = message.toolCalls[0];

    if (toolCall) {
      const kind = params.kinds.get(toolCall.name);

      return {
        // 名字不在注册表里也照样往下走：交给 executor 产出结构化错误，
        // 由 observe 步骤记录下来，而不是在这里中断整个运行。
        action: kind ?? 'tool',
        response: message.content,
        name: toolCall.name,
        input: parseArguments(toolCall.arguments),
        toolCallId: toolCall.id,
        detail: kind ? undefined : `模型请求了未注册的能力: ${toolCall.name}`,
      };
    }

    // ── 兜底：从文本里解析 prompt-JSON ──
    const fallback = parseJsonPlan(message.content, params.kinds);

    if (fallback) {
      return {
        ...fallback,
        response: message.content,
        // 兜底没有上游 id，自己造一个，保证 role=tool 消息能配对
        toolCallId: fallback.toolCallId ?? `fallback_${Date.now()}`,
      };
    }

    // ── 都不是：当成最终回答 ──
    return { action: 'final', response: message.content };
  }
}

/** 解析 tool_calls 的参数串；不是合法 JSON 就原样交出去，让实现方报错。 */
function parseArguments(raw: string): unknown {
  const text = raw.trim();

  if (text === '') {
    return {};
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return raw;
  }
}

/**
 * 从模型的自由文本里抠出计划 JSON。
 *
 * 容忍三种写法（模型很随意）：
 *   {"action":"skill","name":"x","input":{...}}
 *   {"action":"tool","name":"x","arguments":{...}}        ← arguments 与 input 同义
 *   {"final":"..."} / {"action":"final","answer":"..."}   ← 显式收尾
 */
function parseJsonPlan(
  content: string,
  kinds: ToolKinds,
): PlanResult | undefined {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');

  if (start < 0 || end <= start) {
    return undefined;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(
      content.slice(start, end + 1),
    ) as Record<string, unknown>;
  } catch {
    return undefined;
  }

  const action = parsed['action'];

  if (action === 'final') {
    const answer = parsed['answer'] ?? parsed['output'] ?? parsed['final'];

    if (typeof answer === 'string') {
      return { action: 'final', response: answer };
    }

    return undefined;
  }

  if (
    (action === 'skill' || action === 'tool') &&
    typeof parsed['name'] === 'string'
  ) {
    const name = parsed['name'];
    const input = parsed['input'] ?? parsed['arguments'] ?? {};

    return {
      // 信模型给的动作类型，但以注册表为准（模型常把技能写成 tool）
      action: kinds.get(name) ?? action,
      response: '',
      name,
      input,
      toolCallId: `fallback_${name}_${Date.now()}`,
    };
  }

  return undefined;
}
