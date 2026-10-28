import { Module } from '@nestjs/common';
import { FallbackController } from './fallback.controller';

/**
 * FallbackModule —— 未匹配路由的兜底（302 → homePage）。
 *
 * ⚠️ 在 ElpisModule 的 imports 里必须排**最后**。
 *
 * 原因：FallbackController 挂的是 `@Get('{*path}')`（匹配任意路径）。
 * Express 的路由是**按注册顺序**匹配的，先注册先赢。
 * 如果它排在业务模块前面，会出现：
 *   GET /api/proj/product/list → 被兜底抢走 → 302 Found（跳到 /view/project-list）
 * 而正确的行为应该是：
 *   缺 proj_key → 446；有 proj_key → 返回列表数据
 *
 * 为什么不需要 imports ConfigService 的模块：
 *   框架的 ConfigModule 声明了 global: true，任何模块都能直接注入 ConfigService。
 */
@Module({
  controllers: [FallbackController],
})
export class FallbackModule {}
