import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module';
import { ThreadService } from './thread.service';
import { CheckpointService } from './checkpoint.service';

/**
 * MemoryModule —— 线程与检查点。
 *
 * 依赖 StoreModule 导出的 MEMORY_STORE；
 * 本模块不持有任何进程内状态，重启后历史仍在（靠的是存储实现，不是缓存）。
 */
@Module({
  imports: [StoreModule],
  providers: [ThreadService, CheckpointService],
  exports: [ThreadService, CheckpointService],
})
export class MemoryModule {}
