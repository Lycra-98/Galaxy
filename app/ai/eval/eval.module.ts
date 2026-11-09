import { Module } from '@nestjs/common';

/**
 * EvalModule —— 只保留断言库（eval/assertions.ts）作为纯函数出口。
 *
 * 跑批不在框架里：宿主用 npm script 调 assert，再自己出报告 / 页面。
 * 曾经的 EvalRunnerService 是空 provider，已删除。
 */
@Module({})
export class EvalModule {}
