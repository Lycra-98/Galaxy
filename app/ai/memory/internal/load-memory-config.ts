import path from 'path';
import { ConfigService } from '../../../config/config.service';

/**
 * 记忆的配置解析。
 *
 * 形状（与 trace / vector 同一入口，不另起 memory.config.js）：
 *   ai: { store: { memory: {
 *     path: './data/memory',   // 一个线程一个 JSON 的目录
 *     maxTurns: 20,            // 拼进模型的历史最多保留多少条消息
 *   } } }
 *
 * 相对路径按 **cwd**（业务仓根）解析 —— 与 trace / vector / 技能扫描同一基准。
 */
export const DEFAULT_MEMORY_DIR = '.elpis/memory';

/**
 * 历史窗口的框架默认值。
 *
 * 注意 maxTurns 数的是**消息条数**（一条 user、一条 assistant 各算 1），
 * 不是「一问一答算一轮」；按条截断才能保证窗口里不会只剩一条孤立的回答。
 */
export const DEFAULT_MEMORY_MAX_TURNS = 20;

/** 记忆目录（ai.store.memory.path）；没配就用框架默认目录。 */
export function resolveMemoryPath(configService: ConfigService): string {
  const raw = readMemoryConfig(configService).path;

  return toAbsolute(
    typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : DEFAULT_MEMORY_DIR,
  );
}

/**
 * 历史窗口大小（ai.store.memory.maxTurns）。
 *
 * 非数字、非正数一律回落默认值 —— 这里**不允许**「没配就不截断」：
 * 记忆无限增长迟早把上下文撑爆，而那种失败发生在线上，不在启动时。
 */
export function resolveMemoryMaxTurns(configService: ConfigService): number {
  const raw = readMemoryConfig(configService).maxTurns;

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const value = Math.floor(raw);

    if (value > 0) {
      return value;
    }
  }

  return DEFAULT_MEMORY_MAX_TURNS;
}

function readMemoryConfig(configService: ConfigService): {
  path?: unknown;
  maxTurns?: unknown;
} {
  const ai = configService.get<{ store?: { memory?: unknown } }>('ai');
  const raw = ai?.store?.memory;

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as { path?: unknown; maxTurns?: unknown };

    return { path: record.path, maxTurns: record.maxTurns };
  }

  return {};
}

function toAbsolute(target: string): string {
  return path.isAbsolute(target) ? target : path.resolve(process.cwd(), target);
}
