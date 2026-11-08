import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import type { AgentDefinition } from './agent.interface';

const runtimeRequire = createRequire(__filename);

/** 扫描范围：业务仓编译产物目录下的 *.agent.js */
const AGENT_PATTERN = 'dist/agents/**/*.agent.js';

/**
 * 提示词文件解析结果。 */
interface ResolvedPrompt {
  text: string;
  /** 记下来源，便于列表接口与排查。 */
  from: string;
}

/**
 * AgentScannerService —— Agent 声明扫描与注册。
 *
 * 约定（业务仓只要遵守这一条）：
 *   源码 `app/agents/<名字>.agent.ts`
 *   ↓ npm run build:modules
 *   产物 `dist/agents/<名字>.agent.js`，**默认导出** AgentDefinition
 *   ↓ 本服务启动时按 cwd 扫描
 *   进注册表，并打印已注册的 Agent 名
 *
 * Agent 是**纯声明**：这里只做「读进来 + 校验 + 解析提示词」，
 * 绝不执行任何东西 —— 执行在 runtime（T5 起）。
 *
 * promptFile 的解析：
 *   · 指向 .js（编译产物，如 dist/prompts/xxx.prompt.js）→ require 后取字符串导出；
 *   · 其它扩展名（.md / .txt）→ 按 UTF-8 读全文。
 *   两条都支持是为了让长提示词既能走 app/prompts 的编译产物，也能直接放 markdown。
 */
@Injectable()
export class AgentScannerService implements OnModuleInit {
  private readonly logger = new Logger(AgentScannerService.name);

  /** 注册表：name → 定义（prompt 已解析成文本） */
  private readonly registry = new Map<string, AgentDefinition>();

  onModuleInit(): void {
    this.scan();
  }

  /** 扫描并登记。可重复调用（先清空，便于开发期重扫）。 */
  scan(): void {
    this.registry.clear();

    const cwd = process.cwd();

    /**
     * glob 用 require 拿：仓库没装 @types/glob，静态 import 会 TS7016；
     * windowsPathsNoEscape 与 model/index.js 同理（Windows 下反斜杠被当转义符）。
     */
    const glob = runtimeRequire('glob') as {
      sync(pattern: string, options?: Record<string, unknown>): string[];
    };

    const files = glob
      .sync(AGENT_PATTERN, { cwd, absolute: true, windowsPathsNoEscape: true })
      .slice()
      .sort();

    for (const file of files) {
      const relative = path.relative(cwd, file);

      let loaded: unknown;
      try {
        const mod = runtimeRequire(file) as { default?: unknown };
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

      const definition = this.normalize(loaded, relative, cwd);
      if (!definition) {
        continue;
      }

      if (this.registry.has(definition.name)) {
        this.logger.warn(
          `${relative} 的 name "${definition.name}" 与已注册 Agent 重名，已跳过`,
        );
        continue;
      }

      this.registry.set(definition.name, definition);
    }

    this.logger.log(
      `已注册 ${this.registry.size} 个 Agent：${this.names().join(', ') || '(无)'}`,
    );
  }

  /** 按名字取 Agent；取不到返回 undefined。 */
  get(name: string): AgentDefinition | undefined {
    return this.registry.get(name);
  }

  /** 全部 Agent 声明。 */
  list(): AgentDefinition[] {
    return [...this.registry.values()];
  }

  /** 只要名字。 */
  names(): string[] {
    return [...this.registry.keys()];
  }

  // ── 内部 ──────────────────────────────────────────────────────────────

  /** 校验并规整一条声明（含 promptFile 解析）。不合格返回 null。 */
  private normalize(
    value: unknown,
    relative: string,
    cwd: string,
  ): AgentDefinition | null {
    if (typeof value !== 'object' || value === null) {
      this.logger.warn(`${relative} 不是对象，已跳过`);
      return null;
    }

    const candidate = value as Record<string, unknown>;

    if (typeof candidate.name !== 'string' || candidate.name === '') {
      this.logger.warn(`${relative} 缺少 name，已跳过`);
      return null;
    }

    if (!isStringArray(candidate.skills)) {
      this.logger.warn(
        `${relative} 的 skills 必须是字符串数组，已跳过（Agent 只能按名字引用技能）`,
      );
      return null;
    }

    if (!isStringArray(candidate.tools)) {
      this.logger.warn(`${relative} 的 tools 必须是字符串数组，已跳过`);
      return null;
    }

    const inlinePrompt =
      typeof candidate.prompt === 'string' ? candidate.prompt : undefined;
    const promptFile =
      typeof candidate.promptFile === 'string' ? candidate.promptFile : undefined;

    let resolved: ResolvedPrompt | undefined;
    if (promptFile) {
      resolved = this.resolvePromptFile(promptFile, relative, cwd);
      if (!resolved) {
        return null;
      }
    } else if (!inlinePrompt) {
      this.logger.warn(
        `${relative} 既没有 prompt 也没有 promptFile，已跳过（Agent 必须有提示词）`,
      );
      return null;
    }

    return {
      name: candidate.name,
      skills: candidate.skills,
      tools: candidate.tools,
      prompt: resolved ? resolved.text : inlinePrompt,
      promptFile,
      model: typeof candidate.model === 'string' ? candidate.model : undefined,
    };
  }

  /** 把 promptFile 解析成文本；失败返回 undefined（调用方跳过该 Agent）。 */
  private resolvePromptFile(
    promptFile: string,
    relative: string,
    cwd: string,
  ): ResolvedPrompt | undefined {
    const absolute = path.isAbsolute(promptFile)
      ? promptFile
      : path.resolve(cwd, promptFile);

    if (!fs.existsSync(absolute)) {
      this.logger.warn(
        `${relative} 的 promptFile 不存在：${promptFile}（相对 ${cwd}）`,
      );
      return undefined;
    }

    try {
      if (absolute.endsWith('.js')) {
        // 编译产物：取默认导出，退而取任一字符串导出
        const mod = runtimeRequire(absolute) as Record<string, unknown>;
        const text =
          typeof mod.default === 'string'
            ? mod.default
            : Object.values(mod).find((v) => typeof v === 'string');

        if (typeof text !== 'string' || text === '') {
          this.logger.warn(`${relative} 的 promptFile 里没有字符串导出：${promptFile}`);
          return undefined;
        }

        return { text, from: promptFile };
      }

      const text = fs.readFileSync(absolute, 'utf8').trim();
      if (text === '') {
        this.logger.warn(`${relative} 的 promptFile 是空文件：${promptFile}`);
        return undefined;
      }

      return { text, from: promptFile };
    } catch (error) {
      this.logger.warn(
        `${relative} 的 promptFile 解析失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }

  /** 对外展示用：不回提示词正文（可能很长），只回长度与来源。 */
  listForDisplay(): Array<{
    name: string;
    skills: string[];
    tools: string[];
    model?: string;
    promptFile?: string;
    promptLength: number;
  }> {
    return this.list().map((agent) => ({
      name: agent.name,
      skills: agent.skills,
      tools: agent.tools,
      model: agent.model,
      promptFile: agent.promptFile,
      promptLength: agent.prompt?.length ?? 0,
    }));
  }
}

/** 字符串数组校验（skills / tools 都只接受名字）。 */
function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}
