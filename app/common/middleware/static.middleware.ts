import type { INestApplication } from '@nestjs/common';
import express from 'express';
import path from 'path';

/**
 * 静态资源挂载 —— 对照 Koa 1.0 的 `app/middleware.js` 里那两行 koa-static。
 *
 * 1.0 原文：
 *   const koaStatic = require('koa-static');
 *   app.use(koaStatic(path.resolve(__dirname, './public')));        // ① 框架自己的 public
 *   app.use(koaStatic(path.resolve(process.cwd(), './app/public'))); // ② 业务仓的 public
 *
 * 为什么是**两个根**：
 *   框架 public 里有 `/static/logo.png`、`/static/normalize.css` 这类框架自带的资源；
 *   业务 public 里放业务构建产物（`/dist/prod/js/*`、`.tpl`）。
 *   1.0 用两次 koa-static 叠着实现「先找框架、再找业务」。
 *   实测当前两边的内容正好互补：
 *     elpis/app/public      → dist/ + static/
 *     elpis-demo/app/public → dist/
 *   所以 `/static/logo.png` 只能由 ① 提供，`/dist/prod/js/*` 两边都有、以 ① 优先。
 *
 * ── 为什么挂在 main.ts 而不是用 Nest 的中间件机制 ──
 *
 * 三个做法都被验证过不可行（或会破坏 1.0 行为）：
 *
 *   ① `MiddlewareConsumer.apply(express.static(...)).forRoutes('*')`
 *      Nest 12 会把 '*' 编译成 `app.all('/{*path}')` —— 于是静态请求先撞上路由层，
 *      express.static 对目录会 301 加尾斜杠，这个 301 又被全局 Filter 收成
 *      200 + code:50000。表现为「要 logo 却拿到业务错误」。
 *
 *   ② `ServeStaticModule.forRoot({ rootPath })`
 *      它是「挂站点根」的语义，只能挂一个 rootPath，且内部仍走路由层；
 *      而我们需要**两个根叠加**，且必须与 1.0 一样「找不到就 next()」。
 *
 *   ③ 只映射 `/static` 子目录
 *      1.0 是把 `app/public` **整个**当站点根：
 *        /static/logo.png     → app/public/static/logo.png
 *        /dist/prod/js/x.js   → app/public/dist/prod/js/x.js
 *      只挂 /static 会让构建产物（js/css）全部 404，页面白屏。
 *
 * 所以用最直接的方式：拿到 Express 实例，`use` 两次 express.static。
 * 调用时机在 `NestFactory.create()` 之后、`listen()` 之前 ——
 * 此时 Nest 还没注册自己的路由层，静态中间件排在它前面，
 * 与 1.0 的「koaStatic 最先挂」顺序一致。
 *
 * 选项 `{ fallthrough: true }` 等价于 koa-static 的默认行为：
 *   找不到文件就 `next()`，交给后面的路由/兜底，不会 404 卡死。
 * `{ redirect: false }` 关掉 express.static 对目录的 301 尾斜杠跳转 ——
 *   避免上面 ① 提到的「301 被 Filter 收成 50000」那类副作用。
 */
export function applyStaticAssets(app: INestApplication): void {
  // Nest 的 Express 适配器：getInstance() 拿到底层 express 应用
  const httpApp = app.getHttpAdapter().getInstance() as express.Express;

  // ① 框架自带 public。
  //    本文件编译后在 dist/common/middleware/，所以 '../../../' 回到框架根。
  //    注意必须用 __dirname 而不是 cwd —— 独立业务仓里 cwd 是业务根，
  //    那里没有框架的 static/logo.png。
  const frameworkPublic = path.resolve(
    __dirname,
    '..',
    '..',
    '..',
    'app',
    'public',
  );

  // ② 业务仓 public。与 1.0 完全一致用 process.cwd()。
  const businessPublic = path.resolve(process.cwd(), 'app', 'public');

  // 选项直接用字面量，让 TS 按 express.static 的形参类型推断。
  // （不写 `express.ServeStaticOptions`：@types/express@5 没有这个导出，
  //   该类型来自 serve-static 包，硬写会 TS2694。）
  const staticOptions = {
    // 等价于 koa-static 的默认行为：找不到文件就 next()，交给后面的路由/兜底
    fallthrough: true,
    // 关掉 express.static 对目录的 301 尾斜杠跳转，
    // 避免「301 又被全局 Filter 收成 200 + 50000」
    redirect: false,
  };

  // 顺序与 1.0 相同：框架在前、业务在后（同名文件以框架为准）
  httpApp.use(express.static(frameworkPublic, staticOptions));
  httpApp.use(express.static(businessPublic, staticOptions));
}
