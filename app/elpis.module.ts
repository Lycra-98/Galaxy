import { Module, Logger } from '@nestjs/common';
import type { DynamicModule, INestApplication, Type } from '@nestjs/common';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { ExtendModule } from './extend/extend.module';
import { ProjectModule } from './modules/project/project.module';
import { ViewModule } from './modules/view/view.module';
import { AiModule } from './ai/ai.module';
import { FallbackModule } from './common/fallback/fallback.module';
import { applyStaticAssets } from './common/middleware/static.middleware';

// 动态加载（路径在运行期才确定）统一走 runtimeRequire；
// 不覆盖模块级的 require，也不写 `const require = ...`（施工单 5.3）。
const runtimeRequire = createRequire(__filename);

const logger = new Logger('ElpisModule');

/**
 * 递归收集 `*.module.js`。
 *
 * 为什么扫 **dist** 而不是 app/modules：
 *   server.js 只认编译产物（CommonJS）。扫 .ts 要么需要 tsx/ts-node 直跑，
 *   要么得在运行时做一次转译 —— 两条路都在生产环境多一层不确定因素。
 *   约定因此是：源码改完必须 `npm run build:modules`（tsc 输出到 dist/modules）。
 */
function collectModuleFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }

  const files: string[] = [];

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    // 跳过 node_modules / 隐藏目录，避免误扫依赖里的 module.js
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) {
      continue;
    }

    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectModuleFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.module.js')) {
      files.push(full);
    }
  }

  // 排序保证装载顺序稳定（同一份产物多次启动的 imports 顺序必须一致，
  // 否则「谁先注册路由」会变，排查问题时会非常难受）
  return files.sort();
}

/**
 * 从一个编译产物里取出导出的 Module 类。
 *
 * 约定：文件名 `*.module.js`，导出类名以 `Module` 结尾（业务侧按 `<名字>Module` 命名）。
 * 取不到就返回 null —— 这类文件可能是工具模块或空壳，跳过即可。
 *
 * 注意这里用「后缀约定」而不是硬编码类名：框架不认识任何具体业务模块，
 * 只认识「导出名以 Module 结尾的类」这一条规则。
 */
function pickModuleClass(file: string): Type<unknown> | null {
  const loaded = runtimeRequire(file) as Record<string, unknown>;

  for (const key of Object.keys(loaded).sort()) {
    const value = loaded[key];
    if (typeof value === 'function' && key.endsWith('Module')) {
      return value as Type<unknown>;
    }
  }

  return null;
}

/**
 * 扫描业务仓模块。
 *
 * 约定（业务仓只需遵守这一条）：
 *   源码 `app/modules/<name>/<name>.module.ts`
 *   ↓ npm run build:modules（tsc -p tsconfig.json）
 *   产物 `dist/modules/<name>/<name>.module.js`
 *   ↓ 本函数按 cwd 扫描
 *   自动进入 ElpisModule 的 imports
 *
 * 为什么必须基于 `process.cwd()`：
 *   框架是被装在业务仓 node_modules 里的包。启动时 cwd 是**业务仓根**，
 *   而框架自己的代码在 node_modules/elpis 下 —— 两者不是同一个目录树。
 *   用 __dirname 会扫到框架自己（那里没有业务模块）。
 *
 * 为什么不在框架源码里写死模块名：
 *   一旦写死，业务仓每加一个模块都要改框架 —— 框架就成了业务的一部分。
 *   扫描化之后，框架里**不再出现任何业务类名**。
 *
 * 失败策略：
 *   目录不存在（还没 build:modules）→ 只装载框架模块，打一条 warn 后继续启动。
 *   单个文件 require 出错 → 打 error 并**跳过该文件**，不让一个坏文件拖死整个应用。
 */
function scanBusinessModules(): Type<unknown>[] {
  const root = path.resolve(process.cwd(), 'dist', 'modules');

  /**
   * ⚠️ 护栏：不要扫框架自己的产物目录。
   *
   * 本文件编译后位于 `<包根>/dist/elpis.module.js`，所以 `__dirname/modules`
   * 就是框架自己的 `dist/modules`（里面有 project、view 两个模块）。
   *
   * 什么情况下会撞上：
   *   在**框架仓自身**跑（`npm test`、`node local-server.js`）时 cwd 就是框架根，
   *   此时 process.cwd()/dist/modules 与框架自己的产物目录是同一个。
   *   扫下去会把 ProjectModule / ViewModule 再装一遍（它们已在 imports 里），
   *   造成重复注册 —— 实测日志会多出两条「装载业务模块 ProjectModule/ViewModule」。
   *
   * 正常业务仓运行时 cwd 是业务根，两者不同，扫描照常。
   */
  const frameworkModulesDir = path.resolve(__dirname, 'modules');
  const sameDir =
    process.platform === 'win32'
      ? root.toLowerCase() === frameworkModulesDir.toLowerCase()
      : root === frameworkModulesDir;

  if (sameDir) {
    logger.log('当前运行目录就是框架仓自身，跳过业务模块扫描');
    return [];
  }

  if (!fs.existsSync(root)) {
    logger.warn(
      `未找到业务模块产物目录 ${root} —— 只装载框架模块。先执行 npm run build:modules`,
    );
    return [];
  }

  const files = collectModuleFiles(root);
  const modules: Type<unknown>[] = [];

  for (const file of files) {
    const relative = path.relative(root, file);
    try {
      const target = pickModuleClass(file);
      if (target) {
        modules.push(target);
        logger.log(`装载业务模块 ${target.name}  (${relative})`);
      } else {
        logger.warn(`${relative} 里没有导出以 Module 结尾的类，已跳过`);
      }
    } catch (error) {
      logger.error(
        `${relative} 装载失败，已跳过: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  logger.log(`业务模块装载完成：${modules.length} 个`);
  return modules;
}

/**
 * imports 顺序（**语义的一部分，不要调换**）：
 *   1. ExtendModule    基础设施（database / logger）
 *   2. ProjectModule   框架接口 /api/project/*
 *   3. ViewModule      页面渲染 /view/:page
 *   4. 业务模块          扫描结果（顺序由文件路径排序决定，稳定）
 *   5. FallbackModule  ⚠️ 必须最后
 */
function buildImports(): Type<unknown>[] {
  return [
    ExtendModule,
    ProjectModule,
    ViewModule,
    // Agent Runtime（Part3）：框架自带的 AI 分层，静态导入，不参与业务扫描
    AiModule,
    ...scanBusinessModules(),
    // ⚠️ 保持最后：它挂 `@Get('{*path}')` 匹配一切，
    // 排到业务模块前面会把 /api/proj/* 抢走 → 302 跳首页而不是 446/数据
    FallbackModule,
  ];
}

/**
 * ElpisModule —— 框架聚合模块。
 *
 * 职责：把「框架自身提供的能力」集中导入一处，再由 AppModule 引入。
 * 业务侧只需要认识 AppModule，不用逐个知道框架内部有哪些子模块。
 *
 * 对照 Koa 1.0：这一步对应 `elpis-core/index.js` 里那段
 *   configLoader → extendLoader → middlewareLoader → controller → service → routerSchema → router
 * 的顺序调用。Nest 里没有「顺序调用 loader」，取而代之的是 imports 数组 ——
 * 装配关系由容器解析，不由调用顺序决定。
 *
 * ── 为什么装饰器里直接写 imports，同时还提供 register() ──
 *   `register()` 返回 DynamicModule，语义上更"动态"；但它要求调用方写成
 *   `imports: [ElpisModule.register()]` —— 那会改动 AppModule。
 *   所以装饰器里直接用 buildImports()，让 AppModule 保持
 *   `imports: [ConfigModule.register(options), ElpisModule]` 不变。
 *   两条路都走同一个 buildImports()，将来若改成 register() 调用，行为完全一致。
 */
@Module({
  imports: buildImports(),
})
export class ElpisModule {
  /** 动态模块入口（与装饰器里的 imports 等价）。 */
  static register(): DynamicModule {
    return {
      module: ElpisModule,
      imports: buildImports(),
    };
  }

  /**
   * 挂载静态资源。
   *
   * 为什么是**静态方法**而不是 Provider / 中间件类：
   *   静态资源必须在 `NestFactory.create()` 之后、`listen()` 之前
   *   直接 `use` 到 Express 实例上，才能排在 Nest 路由层之前。
   *   一旦走 `MiddlewareConsumer.apply().forRoutes('*')` 或 `ServeStaticModule`，
   *   请求就会先撞上路由层（细节见 static.middleware.ts 的注释），
   *   导致目录 301 被全局 Filter 收成 code:50000。
   *
   * 调用位置（main.ts）：
   *   const app = await NestFactory.create(AppModule.register(options));
   *   ElpisModule.configureStatic(app);   ← 立刻调用
   */
  static configureStatic(app: INestApplication): void {
    applyStaticAssets(app);
  }
}
