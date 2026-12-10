import { Controller, Get, Query } from '@nestjs/common';
import { BaseController } from '../../common/base/base.controller';
import { ProjectService } from './project.service';
import { GetProjectDto } from './dto/get-project.dto';
import { GetListDto } from './dto/get-list.dto';

/** getList 对外暴露的字段（1.0 只吐这五个，避免把整棵 menu 树发给列表接口）。 */
interface DtoProjectItem {
  modelKey: unknown;
  key: unknown;
  name: unknown;
  desc: unknown;
  homePage: unknown;
}

/** model_list 里每个 model 的摘要。 */
interface DtoModel {
  key: unknown;
  name: unknown;
  desc: unknown;
}

/** model_list 里每个 project 的摘要。 */
interface DtoProject {
  key: unknown;
  name: unknown;
  desc: unknown;
  homePage: unknown;
}

/** model/index.js 的结构（本文件只用到这些字段）。 */
interface ModelItem {
  model?: { key?: unknown; name?: unknown; desc?: unknown };
  project?: Record<string, Record<string, unknown>>;
}

/**
 * ProjectController —— 对照 Koa 1.0 的 `app/controller/project.js` + `app/router/project.js`。
 *
 * 1.0 里「路由」和「控制器」是两个文件：
 *   app/router/project.js      router.get('/api/project', controller.get.bind(controller))
 *   app/controller/project.js  async get(ctx) { ... }
 * 而且控制器是 `async get(ctx)` —— 入参是 koa 的 ctx，出参靠 ctx.body。
 *
 * Nest 把两者合成一个类：路径写在 @Get() 上，参数用 @Query 声明，出参用返回值。
 * 三条路由的**路径与 1.0 完全一致**（含下划线的 model_list）。
 *
 * 关于 `extends BaseController`：
 *   1.0 的控制器必须继承基类才能用 success/fail（工厂把 BaseController 传进来）。
 *   Nest 里继承同样成立，但注意一点 ——
 *   **子类有构造器时，必须显式调用 super()**，否则运行时抛
 *   "Must call super constructor in derived class before accessing 'this'"。
 */
@Controller('api/project')
export class ProjectController extends BaseController {
  /**
   * 注入 Service，不自己读 model。
   *
   * 1.0 是 `const { project: projectService } = app.service;` ——
   * 从 loader 建好的对象树上按名字取，控制器根本不知道 service 从哪来。
   * Nest 用构造注入把这条依赖写进类型里：编译期就能看出
   * 「这个控制器需要 ProjectService」，容器负责给。
   */
  constructor(private readonly projectService: ProjectService) {
    super();
  }

  /**
   * GET /api/project?proj_key=demo
   *
   * 对照 1.0 的 `async get(ctx)`：
   *   const { proj_key: projKey } = ctx.request.query      → @Query('proj_key')
   *   projectService.get(projKey)                          → this.projectService.get(...)
   *   if (!projConfig) { this.fail(ctx, '获取项目异常', 50000); return; }
   *                                                        → return this.fail(...)
   *   this.success(ctx, projConfig)                        → return this.success(...)
   *
   * 注意 `projKey` 可能为 undefined（不传 proj_key 时）：
   *   1.0 也是 undefined 直接传给 service.get，然后 service 里
   *   `project[undefined]` 取不到 → 返回 undefined → 走 fail。
   *   所以这里不做默认值、不做校验，保持同一条路径。
   *   这也是为什么本课不写 DTO —— 加了校验会改变「不传参」的返回码。
   */
  @Get()
  get(@Query() dto: GetProjectDto) {
    // 校验已经在 ValidationPipe 里做完了（proj_key 缺失 → 442），
    // 所以这里**不再写任何 if 判断参数**。控制器只处理"参数已合法"之后的事。
    //
    // 注意 DTO 字段是下划线 `proj_key`，而 service 入参是字符串本身 ——
    // 两者名字不同是刻意的：DTO 对齐 HTTP 查询串，service 对齐内部命名。
    const projConfig = this.projectService.get(dto.proj_key);

    if (!projConfig) {
      return this.fail('获取项目异常', 50000);
    }

    return this.success(projConfig);
  }

  /**
   * GET /api/project/list?proj_key=demo
   *
   * 对照 1.0 的 `async getList(ctx)`：
   *   getList({ projKey }) → map 出五个字段 → success(ctx, dtoProjectList)
   *
   * 字段解构顺序（modelKey, key, name, desc, homePage）与 1.0 一致，
   * 因此序列化后的键顺序也一致 —— 别按字母序重排。
   */
  @Get('list')
  getList(@Query() dto: GetListDto) {
    // DTO 的 `proj_key` → service 的 `{ projKey }`：显式改名，
    // 不用解构简写，避免"看着像同名、实际靠 undefined 兜底"的错觉。
    const projectList = this.projectService.getList({ projKey: dto.proj_key });

    const dtoProjectList = projectList.map((item) => {
      // 逐字段挑出来，而不是 `item as DtoProjectItem`：
      //   service 返回的是 Record<string, unknown>，直接断言成有 5 个必填属性的接口
      //   会被 TS 判为 TS2352（两类型重叠不足）。显式取值既避开断言，
      //   也把「到底对外暴露哪五个字段」写在明面上。
      // 字面量的书写顺序 = 序列化后的键顺序，须与 1.0 一致。
      const dto: DtoProjectItem = {
        modelKey: item.modelKey,
        key: item.key,
        name: item.name,
        desc: item.desc,
        homePage: item.homePage,
      };
      return dto;
    });

    return this.success(dtoProjectList);
  }

  /**
   * GET /api/project/model_list   ← 下划线，不是 modelList
   *
   * 对照 1.0 的 `async getModelList(ctx)`：结构是
   *   [ { model: { key, name, desc }, project: { [projKey]: { key, name, desc, homePage } } } ]
   *
   * 两处容易写错的地方：
   *   ① 路径：1.0 的路由文件写的是 `/api/project/model_list`（下划线）
   *   ② `await`：1.0 里 service.getModelList() 是 async，控制器也 await 了 —— 保持一致
   *
   * 另外 `desc` 可能是 undefined（model.js 里没写）。1.0 是直接放进对象，
   * JSON.stringify 会把 undefined 字段整个丢掉。这里的构造方式相同，
   * 所以「有没有 desc 字段」在两边表现一致 —— 不要为了「字段齐全」补空串，
   * 那会改变 JSON 结构。
   */
  @Get('model_list')
  async getModelList() {
    const modelList = (await this.projectService.getModelList()) as ModelItem[];

    const dtoModelList = modelList.reduce<
      { model: DtoModel; project: Record<string, DtoProject> }[]
    >((preList, item) => {
      const { model, project } = item;

      const { key, name, desc } = model as DtoModel;
      const dtoModel: DtoModel = { key, name, desc };

      const dtoProject = Object.keys(project ?? {}).reduce<
        Record<string, DtoProject>
      >((preObj, projKey) => {
        const source = (project as Record<string, Record<string, unknown>>)[
          projKey
        ];
        // 同上：显式取字段，不做 `source as DtoProject` 的断言。
        preObj[projKey] = {
          key: source.key,
          name: source.name,
          desc: source.desc,
          homePage: source.homePage,
        };
        return preObj;
      }, {});

      preList.push({ model: dtoModel, project: dtoProject });
      return preList;
    }, []);

    return this.success(dtoModelList);
  }
}
