import { DynamicModule, Module } from '@nestjs/common';
import { BOOTSTRAP_OPTIONS, BootstrapOptions } from './bootstrap-options';
import { ConfigService } from './config.service';

/**
 * ConfigModule —— 动态模块，负责把「启动入参」和「配置服务」装进容器。
 *
 * 为什么是动态模块（static register 返回 DynamicModule）：
 *   配置在**运行期**才知道（serverStart(options) 的参数），
 *   而 @Module({...}) 装饰器是**定义期**求值的，拿不到运行期的值。
 *   动态模块就是 Nest 给这类「按入参装配」场景留的口子：
 *   调用方在 imports 里写 `ConfigModule.register(options)`，返回一份
 *   带 providers/exports 的运行时模块定义。
 *
 * global: true 的意义：
 *   让 ConfigService 在整个应用里**无需 import 本模块**即可注入。
 *   于是 ExtendModule（database.provider）可以直接
 *   `constructor(private readonly config: ConfigService)` ——
 *   这正是施工单要求的「Config 已 global，不要给 ExtendModule 加 ConfigModule import」。
 *   若不设 global，每个要用配置的模块都得 imports: [ConfigModule]，
 *   等于把「配置是全局能力」这件事重复表达 N 遍。
 */
@Module({})
export class ConfigModule {
  static register(options: BootstrapOptions = {}): DynamicModule {
    return {
      module: ConfigModule,
      global: true,
      providers: [
        /**
         * 把运行期的 options 登记成一个可注入的值。
         *
         * useValue 而不是 useFactory：这里就是「一个现成的值」，
         * 没有任何构造逻辑要跑。用 useFactory: () => options 只是多包一层函数，
         * 而且会让人误以为这里有初始化逻辑。
         *
         * 施工单特别点名禁止：`useFactory: () => new ConfigService(options)` ——
         * 那样等于在工厂里手工 new，绕开了容器对 ConfigService 的管理
         * （拿不到它自己声明的依赖、也没法被替换）。正确姿势是：
         *   options 用 useValue 登记 → ConfigService 按 **class** 注册 → 构造器 @Inject 取用。
         */
        { provide: BOOTSTRAP_OPTIONS, useValue: options },

        /** 按 class 注册，容器负责实例化并解析它的构造器依赖。 */
        ConfigService,
      ],
      exports: [ConfigService],
    };
  }
}
