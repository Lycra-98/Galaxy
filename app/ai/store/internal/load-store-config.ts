import path from 'path';
import { ConfigService } from '../../../config/config.service';

/**
 * ai.store 下两个存储的路径解析 + 向量库的「实现选择」。
 *
 * 形状（只有一个配置入口，不做第二套）：
 *   ai: { store: {
 *     trace: './data/trace',
 *     vector: {
 *       driver: 'file' | 'milvus' | ...        // 仅用于日志与排错（见下）
 *       path: './data/vector',                 // driver=file 时：索引文件目录
 *       fixturesPath: './data/fixtures',       // 入库素材目录（与库无关）
 *       use: <业务实现>,                        // 有它就用业务实现，driver 让位
 *       ...其余键原样交给业务实现（dim / metric / address / collection / token …）
 *     },
 *   } }
 *
 * 相对路径按 **cwd**（业务仓根）解析 —— 与模型加载、技能扫描同一基准，
 * 避免"启动目录不同、文件写到别处"这类排错噩梦。
 */
export const DEFAULT_TRACE_DIR = '.elpis/trace';
export const DEFAULT_VECTOR_DIR = '.elpis/vector';
/** 未配置 fixtures 时的兜底目录（相对业务仓根）。 */
export const DEFAULT_RAG_FIXTURES_DIR = './data/rag';

export function resolveTraceStorePath(configService: ConfigService): string {
  const ai = configService.get<{ store?: { trace?: unknown } }>('ai');
  const raw = ai?.store?.trace;

  return toAbsolute(
    typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : DEFAULT_TRACE_DIR,
  );
}

/**
 * 向量库文件路径（driver=file 或未配 use 时用）。
 *
 * `ai.store.vector` 支持两种写法，两种都认：
 *   'data/vector'                                        字符串 → 就是库目录路径
 *   { path: 'data/vector', fixturesPath: 'data/rag', ... } 对象 → 完整配置
 */
export function resolveVectorStorePath(configService: ConfigService): string {
  const raw = readVectorConfig(configService).path;

  return toAbsolute(
    typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : DEFAULT_VECTOR_DIR,
  );
}

/** 读 ai.store.vector 里的 fixturesPath（字符串或对象两种写法都支持）。 */
export function resolveVectorFixturesPath(
  configService: ConfigService,
): string | undefined {
  const raw = readVectorConfig(configService).fixturesPath;

  if (typeof raw !== 'string' || raw.trim() === '') {
    return undefined;
  }

  return toAbsolute(raw.trim());
}

/**
 * 业务自写的 VectorStore 实现（ai.store.vector.use）。
 *
 * 与 ai.llm.models.*.use / ai.embedding.models.*.use / ai.rag.chunker.use 同一纪律：
 * 有 use 就用业务实现，框架内置的 FileVectorStore 让位。
 *
 * 为什么这里要额外把 options 传进去（而 llm 的 use 不需要）：
 *   向量库的实现必然需要连接信息（address / token / collection）与 schema
 *   （dim / metric），这些只能来自配置。所以工厂/构造器统一接收一个 options 对象，
 *   而不是让业务实现自己去读配置（它拿不到 ConfigService）。
 */
export interface VectorStoreOptions {
  /** 声明用的驱动名：'file' | 'milvus' | …；有 use 时仅用于日志。 */
  driver?: string;
  /** driver=file 的索引目录（已解析成绝对路径）。 */
  path: string;
  /** 入库素材目录（已解析成绝对路径）；与库实现无关。 */
  fixturesPath?: string;
  /** 向量维度。真库建集合/表时必须，file 实现不需要。 */
  dim?: number;
  /** 相似度度量：'COSINE' | 'L2' | 'IP'（大小写由实现自行归一）。 */
  metric?: string;
  /** 其余键（address / collection / token / …）原样透传给业务实现。 */
  [key: string]: unknown;
}

export function resolveVectorStoreOptions(
  configService: ConfigService,
): VectorStoreOptions {
  const ai = configService.get<{ store?: { vector?: unknown } }>('ai');
  const raw = ai?.store?.vector;
  const record =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const options: VectorStoreOptions = {
    ...record,
    driver:
      typeof record.driver === 'string' && record.driver.trim() !== ''
        ? record.driver.trim()
        : 'file',
    path: resolveVectorStorePath(configService),
    fixturesPath: resolveVectorFixturesPath(configService),
  };

  const dim = record.dim;
  if (typeof dim === 'number' && Number.isFinite(dim) && dim > 0) {
    options.dim = Math.floor(dim);
  } else {
    delete options.dim;
  }

  const metric = record.metric;
  if (typeof metric === 'string' && metric.trim() !== '') {
    options.metric = metric.trim().toUpperCase();
  } else {
    delete options.metric;
  }

  return options;
}

/** 业务自写实现的三种形态：类 / 工厂函数 / 实例。 */
export type VectorStoreUse = unknown;

export function resolveVectorStoreUse(
  configService: ConfigService,
): VectorStoreUse | undefined {
  const use = readVectorConfig(configService).use;

  return use === null ? undefined : use;
}

function readVectorConfig(configService: ConfigService): {
  path?: unknown;
  fixturesPath?: unknown;
  use?: unknown;
} {
  const ai = configService.get<{ store?: { vector?: unknown } }>('ai');
  const raw = ai?.store?.vector;

  if (typeof raw === 'string') {
    return { path: raw };
  }

  if (raw && typeof raw === 'object') {
    const record = raw as { path?: unknown; fixturesPath?: unknown; use?: unknown };
    return { path: record.path, fixturesPath: record.fixturesPath, use: record.use };
  }

  return {};
}

function toAbsolute(target: string): string {
  return path.isAbsolute(target) ? target : path.resolve(process.cwd(), target);
}
