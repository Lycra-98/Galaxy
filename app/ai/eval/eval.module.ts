import { Module } from '@nestjs/common';
import { EvalRunnerService } from './eval-runner.service';

@Module({
  providers: [EvalRunnerService],
  exports: [EvalRunnerService],
})
export class EvalModule {}
