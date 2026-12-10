const assert = require('assert');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const supertest = require('supertest');
const md5 = require('md5');

const signKey = 'klx05hb3n1c9ujp8uhxbs2ikkiowp212';
const st = Date.now();

/**
 * project 接口回归 —— Part2 版（Nest 内核）。
 *
 * 与 Koa 时代那份测试的差别：
 *   ① 不再 `require('../../elpis-core')`（旧内核已删除）。
 *      改用 `createElpisApp()` —— 它装配全部管道（442 管道 / 50000 过滤器 /
 *      445 验签 / 446 proj_key）但**不监听端口**，
 *      再由 supertest 打临时端口，所以跑测试不会抢占 8080。
 *   ② model 数据在业务仓（elpis-demo/model），所以测试要先 chdir 到同级 demo 目录：
 *      ModelService 走 `process.cwd()/model`，cwd 不对就拿到空列表。
 *      同级没有 demo（干净检出的框架包）→ 整个 suite skip。
 *   ③ 新增了登录前置：/api/project 在「默认全保护」的守卫下需要登录态，
 *      所以先 POST /api/auth/login 拿 HttpOnly Cookie（supertest.agent 自动带上）。
 *      依赖 demo 的 MySQL 种子账号 admin / admin123；登录失败则 skip 并说明原因。
 */
const demoRoot = path.resolve(__dirname, '..', '..', '..', 'elpis-demo');

describe('测试 project 相关接口', function () {
  this.timeout(60000);

  let app;
  let agent;
  const projectList = [];

  before(async function () {
    // ── 前置：同级必须有业务仓（含编译产物与 model）──
    const demoDist = path.join(demoRoot, 'dist');
    const demoModel = path.join(demoRoot, 'model');

    if (!fs.existsSync(demoRoot) || !fs.existsSync(demoDist) || !fs.existsSync(demoModel)) {
      console.log(`[skip] 未找到同级业务仓或其产物: ${demoRoot}`);
      this.skip();
      return;
    }

    /**
     * ── 必须用 demo 里那份框架拷贝启动，不能用 elpis/dist ──
     *
     * 原因：业务模块（demo/dist/modules/**）里写的是
     *   import { ExtendModule } from 'elpis/dist/extend/extend.module'
     * 从 demo 目录解析，拿到的是 `demo/node_modules/elpis/dist/...` —— 框架的**第二份拷贝**。
     *
     * 而 Nest 的 global 模块是按**类引用**匹配的：如果测试用 elpis/dist 里的
     * ConfigService 注册全局模块，业务模块带来的却是 demo 拷贝里的 ConfigService，
     * 两个类不是同一个对象 → 全局模块认不出 → 报
     *   UnknownDependenciesException: Nest can't resolve dependencies of the
     *   DatabaseProvider (?). ... ConfigService ... available in the ExtendModule module.
     *
     * 正式运行（demo/server.js）只有一份拷贝，不会出现这个问题；
     * 只有在「从框架仓跑测试、业务模块却解析到 demo 拷贝」时才暴露。
     * 所以测试统一走 demo 的拷贝 —— 这也更接近真实部署形态。
     */
    const copyRoot = path.join(demoRoot, 'node_modules', 'elpis');
    const copyMain = path.join(copyRoot, 'dist', 'main.js');
    const ownMain = path.resolve(__dirname, '..', '..', 'dist', 'main.js');

    if (!fs.existsSync(copyMain)) {
      console.log('[skip] demo 里没有 elpis 拷贝，先在 demo 执行 npm install');
      this.skip();
      return;
    }

    // 守卫：拷贝必须与 elpis/dist 一致，否则测的是旧代码（假绿）
    const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (fs.existsSync(ownMain) && sha(ownMain) !== sha(copyMain)) {
      console.log('[skip] demo 的 elpis 拷贝已过期，先在 demo 执行 npm run sync');
      this.skip();
      return;
    }

    // cwd 必须是业务根：ConfigService / ModelService / ViewController 都按 cwd 找文件
    process.chdir(demoRoot);

    const { createElpisApp } = require(copyMain);
    app = await createElpisApp({ name: 'elpis-demo', homePage: '/view/dashboard' });
    await app.init(); // 注册路由，但不 listen

    agent = supertest.agent(app.getHttpServer());

    // ── 登录前置 ──
    let loginBody;
    try {
      const res = await agent
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .set('s_t', String(st))
        .set('s_sign', md5(`${signKey}_${st}`))
        .send({ username: 'admin', password: 'admin123' });
      loginBody = res.body;
    } catch (error) {
      console.log(`[skip] 登录请求失败（数据库不可用？）: ${error.message}`);
      this.skip();
      return;
    }

    if (!loginBody || loginBody.success !== true) {
      console.log(`[skip] 登录未成功，后续接口会被登录守卫拦成 40100: ${JSON.stringify(loginBody)}`);
      this.skip();
      return;
    }

    // ── 项目清单直接从 demo 的 model 取（等价于 1.0 的 model/index.js(app)）──
    // loader 在**框架**里（扫描 cwd/model 取数据），业务仓的 model/ 只有数据文件
    const modelLoader = require(path.join(copyRoot, 'model', 'index.js'));
    const modelList = modelLoader({});
    modelList.forEach((modelItem) => {
      const { project } = modelItem;
      for (const pKey in project) {
        projectList.push(project[pKey]);
      }
    });
  });

  after(async function () {
    if (app) {
      await app.close();
    }
  });

  it('GET /api/project without proj_key', async () => {
    const res = await agent
      .get('/api/project')
      .set('s_t', String(st))
      .set('s_sign', md5(`${signKey}_${st}`));

    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.code, 442);
    assert.ok(
      res.body.message.indexOf(
        "request validate fail: data should have required property 'proj_key'",
      ) > -1,
    );
  });

  it('GET /api/project fail', async () => {
    const res = await agent
      .get('/api/project')
      .query({ proj_key: 'xxxxxxxxxx' })
      .set('s_t', String(st))
      .set('s_sign', md5(`${signKey}_${st}`));

    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.code, 50000);
    assert.strictEqual(res.body.message, '获取项目异常');
  });

  it('GET /api/project with proj_key', async () => {
    for (const projItem of projectList) {
      const { key: projKey } = projItem;

      const res = await agent
        .get('/api/project')
        .query({ proj_key: projKey })
        .set('s_t', String(st))
        .set('s_sign', md5(`${signKey}_${st}`));

      assert.strictEqual(res.body.success, true);
      const resData = res.body.data;
      assert.strictEqual(resData.key, projKey);
      assert.ok(resData.modelKey);
      assert.ok(resData.name);
      assert.notStrictEqual(resData.desc, undefined);
      assert.notStrictEqual(resData.homePage, undefined);

      (resData.menu || []).forEach((menuItem) => checkMenuItem(menuItem));
    }

    function checkMenuItem(menuItem) {
      assert.ok(menuItem.key);
      assert.ok(menuItem.name);
      assert.ok(menuItem.menuType);

      if (menuItem.menuType === 'group') {
        assert.notStrictEqual(menuItem.subMenu, undefined);
        menuItem.subMenu.forEach((sub) => checkMenuItem(sub));
      }
      if (menuItem.menuType === 'module') {
        checkModule(menuItem);
      }
    }

    function checkModule(menuItem) {
      assert.ok(menuItem.moduleType);
      const { moduleType } = menuItem;

      if (moduleType === 'sider') {
        assert.ok(menuItem.siderConfig);
        assert.ok(menuItem.siderConfig.menu);
        menuItem.siderConfig.menu.forEach((sub) => checkMenuItem(sub));
      }
      if (moduleType === 'iframe') {
        assert.ok(menuItem.iframeConfig);
        assert.notStrictEqual(menuItem.iframeConfig.path, undefined);
      }
      if (moduleType === 'custom') {
        assert.ok(menuItem.customConfig);
        assert.notStrictEqual(menuItem.customConfig.path, undefined);
      }
      if (moduleType === 'schema') {
        assert.ok(menuItem.schemaConfig);
        assert.notStrictEqual(menuItem.schemaConfig.api, undefined);
        assert.ok(menuItem.schemaConfig.schema);
      }
    }
  });

  it('GET /api/project/list without proj_key', async () => {
    const res = await agent
      .get('/api/project/list')
      .set('s_t', String(st))
      .set('s_sign', md5(`${signKey}_${st}`));

    assert.strictEqual(res.body.success, true);
    const resData = res.body.data;
    assert.strictEqual(resData.length, projectList.length);
    for (const item of resData) {
      assert.ok(item.modelKey);
      assert.ok(item.key);
      assert.ok(item.name);
      assert.notStrictEqual(item.desc, undefined);
      assert.notStrictEqual(item.homePage, undefined);
    }
  });

  it('GET /api/project/model_list', async () => {
    const res = await agent
      .get('/api/project/model_list')
      .set('s_t', String(st))
      .set('s_sign', md5(`${signKey}_${st}`));

    assert.strictEqual(res.body.success, true);
    const resData = res.body.data;
    assert.ok(resData.length > 0);

    for (const item of resData) {
      assert.ok(item.model);
      assert.ok(item.model.key);
      assert.ok(item.model.name);
      assert.ok(item.project);
      for (const projKey in item.project) {
        assert.ok(item.project[projKey].key);
        assert.ok(item.project[projKey].name);
      }
    }
  });
});
