import { DynamicModule, Module } from '@nestjs/common';
import { BootstrapOptions } from './config/bootstrap-options';
import { ConfigModule } from './config/config.module';
import { ElpisModule } from './elpis.module';

/**
 * AppModule —— 应用根模块。
 *
 * 为什么这里也要 register(options)：
 *   ConfigModule 是动态模块，它的入参只能在**运行期**给出。
 *   而 AppModule 是 NestFactory.create() 的入口，于是 options 从
 *   bootstrap(options) → AppModule.register(options) → ConfigModule.register(options)
 *   一路传下来，形成完整的传参链。
 *   如果 AppModule 保持静态 @Module({ imports: [ConfigModule] })，就传不进来。
 *
 * 对照 Koa 1.0：这些装配动作原来散在 `elpis-core/index.js` 的 start() 里，
 * 靠 loader 的**调用顺序**解决依赖（config 先加载，extend 后加载才能读到 app.config）。
 * Nest 里顺序由容器决定 —— 只要 ConfigModule 声明 global 并 exports ConfigService，
 * ExtendModule 里的 DatabaseProvider 任何时刻构造都能解析到它。
 */
@Module({})
export class AppModule {
  static register(options: BootstrapOptions = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // 配置最先装进容器（global），后面的模块才能注入 ConfigService
        ConfigModule.register(options),
        // 框架自有能力（database / logger 等 Provider）
        ElpisModule,
      ],
    };
  }
}
