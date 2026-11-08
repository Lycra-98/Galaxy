import type { ModuleRef } from '@nestjs/core';
import path from 'path';
import { createRequire } from 'module';
import type { BuiltinToolFactory, ToolDefinition } from '../tool.interface';

const runtimeRequire = createRequire(__filename);

/**
 * glob 只用到 sync 一个方法。
 *
 * 为什么不像别处那样静态 import：仓库没装 @types/glob，静态 import 会 TS7016；
 * 为一个方法加 devDependency 不划算。按框架既有风格（model/index.js 也是 require）
 * 走 require，只声明用到的那一个签名。
 */
const glob = runtimeRequire('glob') as {
  sync(pattern: string, options?: Record<string, unknown>): string[];
};

/**
 * service-invoke —— 内置工具之一：反射调用 Nest 容器里已注册的 Service 方法。
 *
 * 为什么要它：
 *   业务已经有一堆 Service（各种 XxxService），
 *   不写业务专用工具也能让模型用起来 —— 模型只传「类名 + 方法名 + 参数」。
 *
 * 依赖从哪来：
 *   ModuleRef 由工具模块在启动时注入，这里只负责把它闭包进 execute。
 *
 * 怎么把「字符串类名」变成「容器里的实例」：
 *   ModuleRef.get() 只接受**类型或 token**，而模型给的只能是字符串。
 *   所以先建一份 name → 类 的索引，再用 ModuleRef.get(类, { strict: false })
 *   让 Nest 去解析实例 —— 实例的依赖仍由容器负责，本工具不碰构造。
 *   索引只建一次并缓存。
 */
/**
 * 索引来源（两处都扫，都是**编译产物**）：
 *   ① 框架自己的 dist/modules      —— 框架内置的 XxxService
 *   ② 业务仓的 cwd/dist/modules    —— 业务自己写的 XxxService
 *
 * 为什么框架侧也要扫：
 *   「已注册的 Service」不分框架/业务，模型要能调到框架内置服务才有用；
 *   只扫业务目录会让一半容器能力对工具不可见。
 *
 * 顺序：先框架、后业务，**业务同名覆盖框架**（与「业务可覆盖框架默认」的约定一致）。
 */
const BUSINESS_PATTERN = 'dist/modules/**/*.service.js';

let serviceIndex: Map<string, object> | undefined;

/** 扫一个目录下的 Service 类，写进索引。 */
function collectServices(
  dir: string,
  pattern: string,
  index: Map<string, object>,
): void {
  for (const file of glob.sync(pattern, {
    cwd: dir,
    absolute: true,
    windowsPathsNoEscape: true,
  })) {
    let loaded: Record<string, unknown>;
    try {
      loaded = runtimeRequire(file) as Record<string, unknown>;
    } catch {
      continue;
    }

    for (const [exportName, value] of Object.entries(loaded)) {
      // 约定：导出的类叫什么，模型就传什么（通常是 XxxService）
      if (typeof value === 'function' && exportName.endsWith('Service')) {
        index.set(exportName, value as object);
      }
    }
  }
}

/** 建 name → 类 索引（只建一次）。 */
function getServiceIndex(): Map<string, object> {
  if (serviceIndex) {
    return serviceIndex;
  }

  const index = new Map<string, object>();

  // ① 框架自身：本文件编译后在 dist/ai/tool/builtin/，上溯三级即 dist/modules
  const frameworkModulesDir = path.resolve(__dirname, '..', '..', '..', 'modules');
  collectServices(frameworkModulesDir, '**/*.service.js', index);

  // ② 业务仓（同名覆盖框架）
  collectServices(process.cwd(), BUSINESS_PATTERN, index);

  serviceIndex = index;
  return index;
}

/** 解析入参：service / method 必填，args 可选（按位置传）。 */
function readInput(input: unknown): {
  service: string;
  method: string;
  args: unknown[];
} {
  if (typeof input !== 'object' || input === null) {
    throw new Error(
      '参数错误：需要 { service, method, args? }，例如 { "service": "SomeService", "method": "get", "args": ["x"] }',
    );
  }

  const record = input as Record<string, unknown>;
  const service = record.service;
  const method = record.method;
  const args = record.args;

  if (typeof service !== 'string' || service.trim() === '') {
    throw new Error('参数错误：service 必须是类名字符串，例如 "SomeService"');
  }
  if (typeof method !== 'string' || method.trim() === '') {
    throw new Error('参数错误：method 必须是方法名字符串，例如 "get"');
  }
  if (args !== undefined && !Array.isArray(args)) {
    throw new Error('参数错误：args 必须是数组（按位置传参）');
  }

  return {
    service: service.trim(),
    method: method.trim(),
    args: (args as unknown[] | undefined) ?? [],
  };
}

const serviceInvokeTool: BuiltinToolFactory = ({ moduleRef }) => {
  return {
    name: 'service-invoke',
    description: '调用业务已注册的 Service 方法（传类名与方法名及参数）',
    source: 'builtin',

    inputSchema: {
      type: 'object',
      properties: {
        service: {
          type: 'string',
          description: '容器里已注册的 Service 类名',
        },
        method: {
          type: 'string',
          description: '方法名，例如 get',
        },
        args: {
          type: 'array',
          description: '按位置传给方法的参数数组',
          items: {},
        },
      },
      required: ['service', 'method'],
    },

    async execute(input: unknown): Promise<unknown> {
      const { service, method, args } = readInput(input);

      const index = getServiceIndex();
      const target = index.get(service);

      if (!target) {
        const available = [...index.keys()].sort();
        throw new Error(
          `找不到 Service "${service}"。可用：${
            available.length ? available.join(', ') : '(未扫描到任何 Service)'
          }`,
        );
      }

      // 实例的依赖由容器负责；strict:false 表示在整个应用里找
      const instance = moduleRef.get(target as never, { strict: false }) as
        | Record<string, unknown>
        | undefined;

      if (!instance) {
        throw new Error(`Service "${service}" 没有在容器里注册实例`);
      }

      const fn = instance[method];
      if (typeof fn !== 'function') {
        throw new Error(`Service "${service}" 上没有方法 "${method}"`);
      }

      const result = await (
        fn as (...params: unknown[]) => unknown
      ).apply(instance, args);

      return result;
    },
  };
};

export default serviceInvokeTool;
