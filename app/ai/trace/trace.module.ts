import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module';
import { TraceService } from './trace.service';

/**
 * TraceModule —— 运行记录。
 *
 * 导入 StoreModule 只为拿到 TRACE_STORE 这个令牌；
 * TraceService 自己不认识具体存储实现，也不认识文件系统。
 */
@Module({
  imports: [StoreModule],
  providers: [TraceService],
  exports: [TraceService],
})
export class TraceModule {}
