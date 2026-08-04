const path = require('path');
module.exports = (app) => {
    // 配置静态根目录
    const koaStatic = require('koa-static');
    app.use(koaStatic(path.join(process.cwd(), './app/public')));

    const koaNunjucks = require('koa-nunjucks-2');
    // 模版渲染引擎
    app.use(koaNunjucks({
        ext: 'tpl',
        path: path.join(process.cwd(), './app/public'),
        nunjucksConfig: {
            noCache: true,
            trimBlocks: true
        }
    }));

    // 引入ctx.body解析中间件
    const bodyParser = require('koa-bodyparser');
    app.use(bodyParser({
        formLimit: '1000mb',
        enableTypes: ['form', 'json', 'text']
    }));

    // 引入异常捕获中间件
    app.use(app.middlewares.errorHandler)
    // 引入签名合法性校验
    app.use(app.middlewares.apiSignVerify)
    // 引入api参数校验
    app.use(app.middlewares.apiParamsVerify)
}
