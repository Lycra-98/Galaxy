import { Logger } from '@nestjs/common';
import { ConfigService } from '../../../config/config.service';
import type { McpConfig, McpServerConfig } from '../mcp.types';

/** 本模块没有类可挂 logger，用模块级实例（Nest 的 Logger 不依赖容器）。 */
const logger = new Logger('McpConfig');

/**
 * 读 ai.mcp（与 llm/internal/load-llm-config.ts 读 ai.llm 一个路子）。
 *
 * 返回 { enabled, servers }；没有配置就是 { enabled: false, servers: [] }，
 * 让上层可以「没配也不报错」地跳过整个 MCP 装配。
 *
 * 三种条目的处理（刻意不做"必须有 command"的过滤）：
 *   · 只有 command  → stdio  ✓ 保留
 *   · 只有 url      → HTTP   ✓ 保留（丢掉它等于只支持一半能力）
 *   · 两个都有      → **报错**，不猜
 *   · 两个都没有    → 丢掉 + 警告（半截配置不该拖死启动）
 *   · 没有 name     → 丢掉 + 警告（没有名字就无法在日志里定位）
 */
export function loadMcpConfig(configService: ConfigService): {
  enabled: boolean;
  servers: McpServerConfig[];
} {
  const ai = configService.get<{ mcp?: McpConfig }>('ai');
  const raw = ai?.mcp;

  if (!raw || typeof raw !== 'object') {
    return { enabled: false, servers: [] };
  }

  const enabled = raw.enabled === true;
  const declared = Array.isArray(raw.servers) ? raw.servers : [];
  const servers: McpServerConfig[] = [];

  for (const item of declared) {
    const normalized = normalizeServer(item);
    if (normalized) {
      servers.push(normalized);
    }
  }

  return { enabled, servers };
}

/** 校验并规整单条 server 声明；返回 null 表示丢弃。 */
function normalizeServer(item: unknown): McpServerConfig | null {
  if (typeof item !== 'object' || item === null) {
    logger.warn('忽略一条非对象的 server 声明');
    return null;
  }

  const raw = item as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';

  if (name === '') {
    logger.warn('忽略一条没有 name 的 server 声明（无法在日志里定位）');
    return null;
  }

  const command = nonEmpty(raw.command);
  const url = nonEmpty(raw.url);

  if (command && url) {
    // 不猜：两套传输同时声明时，任何一种选择都可能是错的
    throw new Error(
      `MCP server "${name}" 同时声明了 command 与 url，无法判定走哪种传输。请只留一个`,
    );
  }

  if (!command && !url) {
    logger.warn(`忽略 server "${name}"：command 与 url 都没有`);
    return null;
  }

  const config: McpServerConfig = { name };

  if (typeof raw.timeoutMs === 'number' && raw.timeoutMs > 0) {
    config.timeoutMs = raw.timeoutMs;
  }

  if (command) {
    config.command = command;

    if (Array.isArray(raw.args)) {
      config.args = raw.args.map((arg) => String(arg));
    }
    if (isStringRecord(raw.env)) {
      config.env = raw.env;
    }
    config.cwd = nonEmpty(raw.cwd) ?? undefined;
  } else {
    config.url = url;

    if (isStringRecord(raw.headers)) {
      config.headers = raw.headers;
    }
  }

  return config;
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : undefined;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  return Object.values(value).every((item) => typeof item === 'string');
}
