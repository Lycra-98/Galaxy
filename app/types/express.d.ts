/**
 * Express Request 的类型增强 —— 框架的「请求上下文扩展」契约。
 *
 * 为什么要有这个文件：
 *   框架的两个全局拦截层会往 request 上挂字段：
 *     ProjKeyInterceptor   → request.projKey      （对照 1.0 的 ctx.projKey）
 *     AuthTokenGuard       → request.currentUser  （对照 1.0 的 ctx.currentUser）
 *   但 Express 的 Request 类型里没有这两个字段。业务控制器如果写
 *     @Req() req: Request
 *   就会在 req.projKey 那里报 TS2339。
 *
 *   补救方式只有一种是对的：**声明合并**（module augmentation）。
 *   不要用 `declare module 'express' { interface Request ... }` 覆盖整个模块，
 *   也不要手写 function/export = —— 那会和 @types/express 冲突（TS2309）。
 *
 * 谁消费它：
 *   业务仓在自己的 tsconfig 里 include 这个文件（或通过 `elpis/types/express`
 *   这个 exports 子路径引入），就能直接 `@Req() req: Request` 并访问这两个字段。
 *   注意：只有 `.d.ts` 参与类型，不产生任何运行时代码。
 */
import 'express';

declare module 'express-serve-static-core' {
  interface Request {
    /** 由 ProjKeyInterceptor 挂上：/api/proj/* 的 proj_key 请求头值。 */
    projKey?: string;

    /** 由 AuthTokenGuard 挂上：通过登录校验后的当前用户（DTO 形状由业务定义）。 */
    currentUser?: unknown;
  }
}
