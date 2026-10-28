import { Controller, Get, Res } from '@nestjs/common';
import { ConfigService } from '../../config/config.service';

/** 只用到 redirect，最小接口。 */
interface RedirectResponse {
  redirect(status: number, url: string): void;
}

/**
 * FallbackController —— 对照 Koa 1.0 的 `elpis-core/loader/router.js` 末尾那条兜底路由。
 *
 * 1.0 原文：
 *   // 路由兜底（健壮性）
 *   router.get('(.*)', async (ctx, next) => {
 *       ctx.status = 302;                        // 临时重定向
 *       ctx.redirect(`${app?.options?.homePage ?? '/'}`);
 *   });
 *
 * 所以 1.0 **从来没有 404** —— 访问任意不存在的路径都会 302 跳到首页。
 * 迁到 Nest 之前，Express 的默认 404 会直接返回
 *   {"message":"Cannot GET /...","error":"Not Found","statusCode":404}
 * 与本项目的「HTTP 一律 200 + 业务码」约定不符。
 *
 * ⚠️ 路由写法：`@Get('{*path}')` 而不是 `@Get('*')`
 *   Express 5 用的是 path-to-regexp v8，匿名 `*` 会抛
 *     TypeError: Missing parameter name at index 1
 *   启动即失败。v8 要求通配符**具名**，且 `{...}` 表示可选组 ——
 *   于是 `{*path}` 同时匹配 `/`（零段）和 `/any/deep/path`（多段）。
 *   ViewController 的 `':page/{*path}'` 是同一套语法。
 *
 * ⚠️ 注册顺序：本模块必须在 ElpisModule 的 imports **最后**
 *   否则 `@Get('{*path}')` 会抢走排在后面的路由，例如
 *   GET /api/proj/product/list → 302 跳首页，而不是 446 / 列表数据。
 *   Express 的路由是按注册顺序匹配的，先注册先赢。
 */
@Controller()
export class FallbackController {
  constructor(private readonly configService: ConfigService) {}

  @Get('{*path}')
  fallback(@Res() res: RedirectResponse): void {
    const homePage = this.configService.get<string>('homePage') ?? '/';
    res.redirect(302, `${homePage}`);
  }
}
