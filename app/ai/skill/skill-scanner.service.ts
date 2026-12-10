import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import path from 'path';
import { createRequire } from 'module';
import type { SkillDefinition } from './skill.interface';

// 动态加载（路径运行期才确定）统一走 runtimeRequire，不覆盖模块级 require
const runtimeRequire = createRequire(__filename);

/**
 * glob 只用到 sync 一个方法。
 *
 * 为什么不像其它地方那样静态 import：
 *   仓库里没装 @types/glob，静态 import 会报 TS7016（无声明文件）；
 *   而为了一个方法新增 devDependency 不划算。
 *   这里按框架既有风格（`model/index.js` 也是 require('glob')）走 require，
 *   只声明用到的那一个签名。
 *
 * windowsPathsNoEscape 与 model/index.js 同样的理由：
 *   glob v8 在 Windows 上默认把反斜杠当转义符，必须显式关掉。
 */
const glob = runtimeRequire('glob') as {
  sync(pattern: string, options?: Record<string, unknown>): string[];
};

/** 扫描范围：业务仓编译产物目录下的 *.skill.js */
const SKILL_PATTERN = 'dist/skills/**/*.skill.js';

/**
 * 装配给模型的工具声明（function calling 的形状）。
 *
 * 只有 name / description / inputSchema —— **execute 永远不进这个结构**：
 * 它只是给模型看的「菜单」，模型挑名字与参数，执行发生在框架进程内。
 */
export interface SkillToolPayload {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/**
 * SkillScannerService —— 技能扫描与注册。
 *
 * 约定（业务仓只要遵守这一条）：
 *   源码 `app/skills/<名字>.skill.ts`
 *   ↓ npm run build:modules（tsc）
 *   产物 `dist/skills/<名字>.skill.js`，**默认导出** SkillDefinition
 *   ↓ 本服务启动时按 cwd 扫描
 *   进注册表，并打印「已注册的技能名」与「发给模型的声明」
 *
 * 与 Part2 的业务模块扫描同一思路：业务加技能不改框架。
 *
 * 为什么扫 dist 而不是 app/skills：
 *   server.js 只认编译产物；扫 .ts 要么引入 ts-node 直跑、要么运行期转译，
 *   都会给启动路径加不确定性。
 *
 * 失败策略：单个文件坏了就跳过并 warn，不让一个技能拖死整个应用；
 * 字段不全的也跳过（宁可少一个技能，也不能把坏数据发给模型）。
 */
@Injectable()
export class SkillScannerService implements OnModuleInit {
  private readonly logger = new Logger(SkillScannerService.name);

  /** 注册表：name → 定义 */
  private readonly registry = new Map<string, SkillDefinition>();

  onModuleInit(): void {
    this.scan();
  }

  /** 扫描并登记。可重复调用（会先清空，便于开发期手动重扫）。 */
  scan(): void {
    this.registry.clear();

    const cwd = process.cwd();
    const files = glob
      .sync(SKILL_PATTERN, { cwd, absolute: true, windowsPathsNoEscape: true })
      .slice()
      .sort();

    for (const file of files) {
      const relative = path.relative(cwd, file);

      let loaded: unknown;
      try {
        const mod = runtimeRequire(file) as { default?: unknown };
        // 约定默认导出；同时兼容 module.exports 直接给对象的写法
        loaded =
          mod && typeof mod === 'object' && 'default' in mod ? mod.default : mod;
      } catch (error) {
        this.logger.warn(
          `${relative} 加载失败，已跳过：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        continue;
      }

      if (!isSkillDefinition(loaded)) {
        this.logger.warn(
          `${relative} 不是合法的 SkillDefinition（需要 name / description / inputSchema / execute），已跳过`,
        );
        continue;
      }

      if (this.registry.has(loaded.name)) {
        this.logger.warn(
          `${relative} 的 name "${loaded.name}" 与已注册技能重名，已跳过（保留先注册的那个）`,
        );
        continue;
      }

      this.registry.set(loaded.name, loaded);
    }

    // 两行启动日志：让人肉眼确认「扫到了什么」和「要发给模型什么」
    this.logger.log(
      `已注册 ${this.registry.size} 个技能：${this.names().join(', ') || '(无)'}`,
    );
    this.logger.log(
      `tools 声明（本节只打印，不发送）：${JSON.stringify(this.toToolsPayload())}`,
    );
  }

  /** 按名字取技能；取不到返回 undefined（由调用方决定怎么报错）。 */
  get(name: string): SkillDefinition | undefined {
    return this.registry.get(name);
  }

  /** 已注册的全部定义。 */
  list(): SkillDefinition[] {
    return [...this.registry.values()];
  }

  /** 已注册的名字，便于日志与排查。 */
  names(): string[] {
    return [...this.registry.keys()];
  }

  /**
   * 把已注册技能序列化成 function calling 的 tools 数组。
   *
   * 后面几节会用到：
   *   · 调模型时作为可用工具声明带着（模型据此决定调谁、传什么参数）；
   *   · Trace 里记录「这次给了模型哪些工具」；
   *   · Eval 里断言工具集合是否变化。
   *
   * 本节只打印，不发送。
   */
  toToolsPayload(): SkillToolPayload[] {
    return this.list().map((skill) => ({
      type: 'function',
      function: {
        name: skill.name,
        description: skill.description,
        parameters: skill.inputSchema,
      },
    }));
  }
}

/** 运行时校验：四个字段齐全才算合法技能。 */
function isSkillDefinition(value: unknown): value is SkillDefinition {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.name === 'string' &&
    candidate.name.length > 0 &&
    typeof candidate.description === 'string' &&
    typeof candidate.inputSchema === 'object' &&
    candidate.inputSchema !== null &&
    typeof candidate.execute === 'function'
  );
}
