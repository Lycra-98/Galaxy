const path = require('path');

module.exports = (app) => {
    // 配置静态根目录
    // 两份：框架自己的 public（npm 装成包后可服务框架的 logo/normalize.css）
    //       业务仓的 public（本项目 cwd 下的 app/public）
    const koaStatic = require('koa-static');
    app.use(koaStatic(path.resolve(__dirname, './public')));
    app.use(koaStatic(path.resolve(process.cwd(), './app/public')));

    // 模版渲染引擎
    const koaNunjucks = require('koa-nunjucks-2');
    app.use(koaNunjucks({
        ext: 'tpl',
        path: path.resolve(process.cwd(), './app/public'),
        nunjucksConfig: {
            noCache: true,
            trimBlocks: true
        }
    }));

    // 引入 ctx.body 解析中间件（必须在参数校验之前，否则校验拿不到 body）
    const bodyParser = require('koa-bodyparser');
    app.use(bodyParser({
        formLimit: '1000mb',
        enableTypes: ['form', 'json', 'text']
    }));

    // 顺序不能乱：
    //   errorHandler 要最外层，才能兜住后面所有中间件抛出的异常
    //   apiSignVerify 先验签（445）
    //   apiParamsVerify 再按 routerSchema 校验参数（442）
    //   projectHandler 最后处理 /api/proj/ 的 proj_key（446）
    app.use(app.middlewares.errorHandler);
    app.use(app.middlewares.apiSignVerify);
    app.use(app.middlewares.apiParamsVerify);
    app.use(app.middlewares.projectHandler);
}
