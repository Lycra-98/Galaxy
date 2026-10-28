import { Injectable, Logger } from '@nestjs/common';
import path from 'path';
import { createRequire } from 'module';

// 动态加载（路径在运行期才确定）统一走 runtimeRequire；
// 不覆盖模块级的 require，也不写 `const require = ...`（施工单 5.3）。
const runtimeRequire = createRequire(__filename);

/**
 * 1.0 的 model 加载器签名：`module.exports = (app) => modelList`。
 * 虽然它声明了 app 参数，但实现里**完全没用到** ——
 * 路径靠 `process.cwd()` 算，见 model/index.js 第 54 行。
 * 这里如实声明成 unknown，不伪造一个「会用到 app」的假象。
 */
type ModelLoader = (app: unknown) => unknown[];

/**
 * ModelService —— 封装 `model/index.js` 的加载。
 *
 * 为什么单独一个 Service，而不是让 ProjectService 直接 require：
 *   1. model/index.js 是 Part1 留下的 CommonJS + glob 实现，**本身不改**（施工单要求）。
 *      直接 require 会把 CJS 的 require 语义、缓存语义、cwd 依赖散进业务 Service。
 *   2. 只在一处出现「怎么加载模型」，将来若换成读数据库或缓存，只改这个类。
 *   3. ProjectService 因此能保持纯逻辑、可注入、可替换 —— 与 1.0 里
 *      service 通过闭包持有 modelList 的做法相比，依赖关系变显式了。
 *
 * 与 1.0 的对齐点：
 *   - 1.0 在 `app/service/project.js` 工厂体内执行一次 `model/index.js(app)`，
 *     也就是**每个 service 实例构造前算一次**（实际是模块加载期）。
 *   - 这里用惰性 + 缓存：首次调用算一次，之后复用。
 *     两者对「同一进程内 model 不变」的假设一致；差别只是首次计算的时机。
 */
@Injectable()
export class ModelService {
  private readonly logger = new Logger(ModelService.name);

  /** 缓存。null 表示还没加载过（注意不能用 [] 表示未加载，那是合法的空结果）。 */
  private modelList: unknown[] | null = null;

  /**
   * 取模型列表。
   *
   * 返回值就是 model/index.js 的原始结构：
   *   [{ model: {...}, project: { [projKey]: {...} } }, ...]
   * 不做任何二次加工 —— 保证与 1.0 的 JSON 结构逐字节一致。
   */
  getModelList(): unknown[] {
    if (this.modelList === null) {
      this.modelList = this.load();
    }
    return this.modelList;
  }

  /**
   * 定位并执行 1.0 的加载器。
   *
   * 路径推导：本文件编译后在 `dist/modules/project/`，
   * 所以 `__dirname/../../../model/index.js` = 框架根下的 `model/index.js`。
   * 用 __dirname 而不是 cwd：cwd 是**业务仓**，那里只有 model 数据、没有 loader。
   */
  private load(): unknown[] {
    const loaderPath = path.resolve(
      __dirname,
      '..',
      '..',
      '..',
      'model',
      'index.js',
    );

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const loader = runtimeRequire(loaderPath) as ModelLoader;

    // 1.0 传的是 koa 的 app 实例；加载器不读它，这里传一个空对象即可。
    // 不传 app.config 之类的东西，是为了不让人误以为加载器会读配置。
    const modelList = loader({});

    if (!Array.isArray(modelList) || modelList.length === 0) {
      this.logger.warn(
        `模型列表为空。model/index.js 按 process.cwd() 找模型目录，当前 cwd=${process.cwd()}`,
      );
    }

    return modelList;
  }
}
