import { Injectable } from '@nestjs/common';
import { ModelService } from './model.service';

/** model/index.js 产出结构的类型描述（只描述本 Service 用到的部分）。 */
interface ProjectModelItem {
  model?: { key?: string; [key: string]: unknown };
  project?: Record<string, Record<string, unknown>>;
}

/** getList 的入参。1.0 的签名是 `getList({ projKey } = {})`，这里保持一致。 */
export interface GetListParams {
  projKey?: string;
}

/**
 * ProjectService —— 对照 `app/service/project.js`（1.0）。
 *
 * 1.0 是一个工厂函数返回匿名类：
 *   module.exports = (app) => {
 *     const BaseService = require('./base')(app);
 *     const modelList = require('../../model/index.js')(app);   // 闭包持有
 *     return class ProjectService extends BaseService { get(){} getList(){} getModelList(){} };
 *   }
 *
 * 迁移到 Nest 的三处必然变化，其余一字未改：
 *   ① 工厂 + 匿名类  → @Injectable() 具名类
 *   ② 闭包持有 modelList → 构造注入 ModelService（依赖显式化）
 *   ③ 继承 BaseService（只为了拿 app/config/curl）→ 去掉继承
 *      BaseService 的三个字段在本类里一个都没用到，
 *      继承它只会把 koa 时代的 app 耦合带进来。
 *      ConfigService / DatabaseProvider 需要时按需注入，不需要就在构造器里不写。
 *
 * 业务逻辑（三个方法的方法体）与 1.0 **逐行等价**，这是本课的验收点：
 *   返回值 JSON 结构必须完全一致（含 model/index.js 注入的 key / modelKey 字段）。
 */
@Injectable()
export class ProjectService {
  constructor(private readonly modelService: ModelService) {}

  /**
   * 根据 projKey 获取项目配置（含 menu 树）。
   *
   * 1.0 的写法是 forEach + 覆盖，**取最后一个匹配**：
   *   多个模型下若有同名 projKey，后面的会覆盖前面的。
   * 这里保持同样的语义 —— 不用 find（那会取第一个），行为会变。
   */
  get(projKey: string): Record<string, unknown> | undefined {
    const modelList = this.modelService.getModelList() as ProjectModelItem[];

    let projConfig: Record<string, unknown> | undefined;

    modelList.forEach((modelItem) => {
      // 注意 modelItem.project 可能不存在（只提供了 model.js、没有 project 目录），
      // 1.0 在这里直接解引用 project[projKey]，没有做保护。
      // 为了行为一致，这里也不加保护 —— 加了反而会让「1.0 会抛错」的场景静默通过。
      const project = modelItem.project as Record<string, Record<string, unknown>>;
      if (project[projKey]) {
        projConfig = project[projKey];
      }
    });

    return projConfig;
  }

  /**
   * 获取列表。
   *
   * @param params.projKey 可选：传了就只取「含该 key 的模型」下的全部项目；不传取全量。
   *
   * 1.0 的 reduce 语义（逐条照搬）：
   *   - projKey 存在、但该模型下没有这个 key → 整个模型跳过
   *   - 否则把该模型 project 下的**所有**项目全部推入（不只是 projKey 那一个）
   *   - `for...in` 会遍历原型链上的可枚举属性，1.0 如此，这里保留
   */
  getList({ projKey }: GetListParams = {}): Record<string, unknown>[] {
    const modelList = this.modelService.getModelList() as ProjectModelItem[];

    return modelList.reduce<Record<string, unknown>[]>((preList, modelItem) => {
      const { project } = modelItem;

      if (projKey && !project?.[projKey]) {
        return preList;
      }

      // 与 1.0 一致：model-only 的条目（没有 project）在这里不会贡献任何项目。
      // for...in 对 undefined 是安全的（零次迭代），所以不加额外判断也不会崩。
      for (const pKey in project) {
        preList.push(project[pKey]);
      }

      return preList;
    }, []);
  }

  /**
   * 获取所有模型与项目的结构化数据。
   *
   * 1.0 声明成 async 但内部没有 await —— 保留 async，
   * 这样调用方 `await service.getModelList()` 的写法在迁移前后都成立。
   */
  async getModelList(): Promise<unknown[]> {
    return this.modelService.getModelList();
  }
}
