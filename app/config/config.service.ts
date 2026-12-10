import { Inject, Injectable } from '@nestjs/common';
import path from 'path';
import { BOOTSTRAP_OPTIONS, BootstrapOptions } from './bootstrap-options';
import { createRequire } from 'module';

// 动态加载（路径在运行期才确定）统一走 runtimeRequire；
// 不覆盖模块级的 require，也不写 `const require = ...`（施工单 5.3）。
const runtimeRequire = createRequire(__filename);

/**
 * ConfigService —— 对照 Koa 1.0 的 `elpis-core/loader/config.js` + `elpis-core/env.js`。
 *
 * Koa 版的四层合并（config.js L18-49）：
 *   ① 框架 config/config.default.js
 *   ② 业务 cwd/config/config.default.js        （浅覆盖 ①）
 *   ③ 业务 cwd/config/config.{local|beta|prod}.js（按 _ENV 覆盖，只读业务侧）
 *   ④ 最后赋给 app.config
 * 本类保留同样的四层，只是把第 ④ 层从「赋给 app.config」换成「构造器里算好存在字段上」，
 * 并新增第 ⑤ 层：serverStart(options) 的入参 —— 1.0 里它单独存在 app.options，
 * 本版按施工单要求并入同一份配置（options 优先级最高）。
 *
 * 为什么不装 @nestjs/config：
 *   它自带 .env 解析、缓存、多文件加载、ConfigModule.forRoot({load}) 等一整套机制。
 *   本项目的配置约定是「框架 default + 业务 default + 业务 env 文件 + options」，
 *   用 @nestjs/config 反而要为它写一堆 load 适配，等于把简单规则塞进框架的抽象里。
 *   这里 60 行就能把 1.0 的规则 1:1 搬过来，可读性更好。
 */
@Injectable()
export class ConfigService {
  /** 合并后的最终配置。对照 1.0 的 `app.config`。 */
  private readonly merged: Record<string, unknown>;

  /** 当前环境字符串。对照 `env.get()`：缺省 'local'。 */
  private readonly envName: string;

  constructor(
    @Inject(BOOTSTRAP_OPTIONS) private readonly options: BootstrapOptions,
  ) {
    this.envName = process.env._ENV ?? 'local';
    this.merged = this.buildMergedConfig();
  }

  // ── 对外读取 ────────────────────────────────────────────────────────────

  /**
   * 取一个配置项。对照 1.0 的 `app.config.xxx`。
   *
   * 泛型 T 只是方便调用方标注期望类型，**不做任何运行时转换** ——
   * 与 1.0 直接读对象属性一致。取不到就是 undefined，不抛错
   * （1.0 里读不存在的键同样是 undefined）。
   */
  get<T = unknown>(key: string): T | undefined {
    return this.merged[key] as T | undefined;
  }

  /** 整份配置的快照（只读用途，例如健康检查里打印环境）。 */
  all(): Readonly<Record<string, unknown>> {
    return this.merged;
  }

  /** 当前环境名。对照 `env.get()`。 */
  getEnv(): string {
    return this.envName;
  }

  /**
   * 取启动参数原文（`serverStart(options)` 传进来那一份）。
   *
   * 为什么需要它：1.0 的 ViewController 会把整个 options 对象序列化后塞进模板
   *   options: JSON.stringify(app.options)
   * 前端拿到后 `window.options = JSON.parse(...)`。
   * 而 options 已经并入 merged 配置（最后一层覆盖），merged 里混了框架/业务配置，
   * 直接 JSON.stringify(merged) 会把配置文件里的内容一起吐给浏览器 —— 那是泄漏。
   * 所以必须保留一份**原始 options**。
   *
   * 为什么不让 ViewController 直接 @Inject(BOOTSTRAP_OPTIONS)：
   *   那会把「配置注入令牌」泄漏到业务代码里，等于绕过 ConfigService 开了第二个取值入口。
   *   ConfigService 本来就持有 options（构造器注入），由它转发即可。
   *
   * 返回的是构造时注入的那个对象本身（不做深拷贝）——
   * 与 1.0 的 `app.options` 语义一致：就是同一个引用。
   */
  getBootstrapOptions(): BootstrapOptions {
    return this.options;
  }

  // ── 环境判断（与 elpis-core/env.js 逐条一致） ──────────────────────────

  /** 严格等于 'local'。注意：_ENV 未设置时返回 false（与 1.0 的 isLocal 相同）。 */
  isLocal(): boolean {
    return process.env._ENV === 'local';
  }

  isBeta(): boolean {
    return process.env._ENV === 'beta';
  }

  isProduction(): boolean {
    return process.env._ENV === 'production';
  }

  // ── 合并实现 ────────────────────────────────────────────────────────────

  private buildMergedConfig(): Record<string, unknown> {
    // ① 框架默认
    const frameworkDefault = this.loadModuleFile(
      path.resolve(__dirname, '..', '..', 'config', 'config.default.js'),
    );

    // ② 业务默认
    const businessDefault = this.loadModuleFile(
      path.resolve(process.cwd(), 'config', 'config.default.js'),
    );

    // ③ 业务环境文件
    const envFile = path.resolve(
      process.cwd(),
      'config',
      `config.${this.envFileSuffix()}.js`,
    );
    const envOverlay = this.loadModuleFile(envFile);

    /**
     * ④ 逐层**深合并**，options 最后覆盖。
     *
     * 为什么必须是深合并而不是展开运算符：
     *   浅合并 `{ ...a, ...b }` 在嵌套对象上是**整段替换**。
     *   典型翻车场景：业务 default 里写了
     *     ai.llm.models.qwen = { provider, baseURL, model, apiKey }
     *   本地 local 只想覆盖 apiKey：
     *     ai.llm.models.qwen = { apiKey: '真key' }
     *   浅合并的结果是 qwen 变成只剩 { apiKey } —— provider / baseURL / model 全丢，
     *   而且 models 下其它没被提到的模型也被整段覆盖掉。
     *   深合并保证「只改点到的那个叶子，其余路径原样保留」。
     *
     * 合并顺序与 1.0 一致：框架 default → 业务 default → 环境文件 → 启动参数。
     * 数组按「整体替换」处理（配置里的数组是一份完整清单，不该按下标拼接）。
     */
    let merged: Record<string, unknown> = {};

    merged = deepMerge(merged, frameworkDefault);
    merged = deepMerge(merged, businessDefault);
    merged = deepMerge(merged, envOverlay);
    merged = deepMerge(merged, this.options as Record<string, unknown>);

    return merged;
  }

  /**
   * 环境文件后缀。
   *
   * 1.0 的 config.js 用 `app.env.isLocal() / isBeta() / isProduction()` 三选一，
   * 三者都不满足（例如 _ENV 未设置）时**不加载任何环境文件**。
   * 这里用同一个判据，未设 _ENV 时退化成 'dev' —— 这个名字只是为了让
   * 路径拼出来一个大概率不存在的文件（loadModuleFile 会安全返回 {}），
   * 从而保持「不加环境覆盖」的等价行为。
   */
  private envFileSuffix(): string {
    if (this.isLocal()) return 'local';
    if (this.isBeta()) return 'beta';
    if (this.isProduction()) return 'prod';
    return 'none';
  }

  /**
   * 读一个 CommonJS 配置文件。
   *
   * 1.0 的 loader 用 try/catch 包住 require，文件不存在就打印
   * `[exception] xxx file exception` 然后继续 —— 也就是「配置缺失不算错误」。
   * 这里保留这个语义，但**不再打印**：启动期少了业务配置文件是常态
   * （框架自己跑时就没有），打日志反而制造噪音。
   *
   * 注意 require 的路径是运行期算出来的绝对路径，所以这里不能用静态 import。
   */
  private loadModuleFile(filePath: string): Record<string, unknown> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const loaded = runtimeRequire(filePath) as unknown;
      if (loaded && typeof loaded === 'object') {
        return loaded as Record<string, unknown>;
      }
      return {};
    } catch {
      return {};
    }
  }
}

/** 是否为「纯对象」——只有纯对象才继续递归，数组和 Date 等按值整体覆盖。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * 深合并：把 overlay 合进 base，返回新对象（不改动入参）。
 *
 * 规则：
 *   · 两边都是纯对象 → 递归逐键合并；
 *   · 其余情况（字符串/数字/数组/null…）→ overlay 整体替换 base；
 *   · overlay 里的 undefined 视为「没写」，跳过，不用它覆盖已有值。
 *
 * 深度不限：ai.llm.models.<名字>.apiKey 这种四层路径也能正确只改叶子。
 */
function deepMerge<T extends Record<string, unknown>>(base: T, overlay: unknown): T {
  if (!isPlainObject(overlay)) {
    return (overlay === undefined ? base : (overlay as T));
  }

  const result: Record<string, unknown> = { ...base };

  for (const [key, value] of Object.entries(overlay)) {
    if (value === undefined) {
      continue;
    }

    const current = result[key];
    result[key] =
      isPlainObject(current) && isPlainObject(value)
        ? deepMerge(current, value)
        : value;
  }

  return result as T;
}
