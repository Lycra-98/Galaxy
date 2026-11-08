import { Injectable } from '@nestjs/common';

/**
 * 评测运行器（空壳）。
 *
 * T11 起：读取业务仓提供的用例，逐条执行并产出 pass/fail 报告。
 * 框架不暴露评测接口（报告由业务侧命令与页面消费）。
 */
@Injectable()
export class EvalRunnerService {}
