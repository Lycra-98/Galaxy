import { Module } from '@nestjs/common';
import { ExtendModule } from '../../extend/extend.module';
import { ViewController } from './view.controller';

/**
 * ViewModule —— 页面渲染的功能域。
 *
 * imports: [ExtendModule] 的原因：
 *   ViewController 要注入 LoggerProvider（1.0 里用 app.logger 打两行日志），
 *   而 LoggerProvider 定义并 export 在 ExtendModule 里。
 *   控制器能注入哪些 provider，取决于「所在模块 import 了哪些模块」。
 *
 * 为什么不需要 providers：
 *   ViewController 自己不提供任何可注入对象。它依赖的两个东西都能从别处拿到：
 *     ConfigService —— ConfigModule 是 global，任何模块可直接注入
 *     LoggerProvider —— 由 ExtendModule 导出
 *
 * ⚠️ 这里**不得**出现配置注入令牌（那个 Symbol）：
 *   它只允许存在于 ConfigModule 内部（provider 登记）与 ConfigService（构造器 @Inject）。
 *   一旦 ViewModule 也引用它，就等于把配置注入机制泄漏到业务模块层，
 *   后面每个模块都会想"我是不是也能直接拿启动参数"。
 *   取启动参数的唯一入口是 ConfigService.getBootstrapOptions()。
 */
@Module({
  imports: [ExtendModule],
  controllers: [ViewController],
})
export class ViewModule {}
