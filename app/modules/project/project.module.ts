import { Module } from '@nestjs/common';
import { ModelService } from './model.service';
import { ProjectController } from './project.controller';
import { ProjectService } from './project.service';

/**
 * ProjectModule —— project 这一功能域的装配单位。
 *
 * 对照 Koa 1.0：1.0 里 project 的三件套**没有模块概念**，靠 loader 扫目录自动拼起来：
 *   elpis-core/loader/controller.js  → 扫 app/controller/project.js  → app.controller.project
 *   elpis-core/loader/service.js     → 扫 app/service/project.js     → app.service.project
 *   elpis-core/loader/router.js      → 扫 app/router/project.js      → router.get('/api/project', ...)
 * 三个 loader 各自独立扫描，谁都不认识谁 —— 装配关系只存在于"目录名相同"这个约定里。
 *
 * Nest 把这份约定变成显式声明：
 *   controllers: [ProjectController]       ← 这个模块对外暴露哪些路由
 *   providers:   [ProjectService, ModelService]  ← 这个模块内部有哪些可注入对象
 *   exports:     [ProjectService]          ← 这个模块愿意把哪个能力给别的模块用
 *
 * 为什么 BaseController 不写进 providers：
 *   它没有 @Injectable()，也没有任何依赖需要在容器里被解析 ——
 *   它只是一个「被继承的方法容器」。把它登记成 provider 没有意义，
 *   而且会让人误以为需要注入它（实际是 extends，不是 inject）。
 *   判断标准：**被 extends 的基类不需要进 providers；被 constructor 注入的才需要。**
 *
 * 为什么 exports 只导出 ProjectService：
 *   其它模块（将来的 Skill / Agent）要的是「查项目配置」这个能力，
 *   不需要控制器，也不需要 ModelService 这个加载器细节。
 *   少导出一点，模块边界就清楚一点。
 */
@Module({
  controllers: [ProjectController],
  providers: [ProjectService, ModelService],
  exports: [ProjectService],
})
export class ProjectModule {}
