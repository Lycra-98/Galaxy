module.exports = (app, router) => {
    const { view: viewController } = app.controller;

    // 用户输入 http://ip:port/view/xxx 能渲染出对应的页面
    // 用户输入 http://ip:port/view/xxx/xx/xx 也能渲染（前端用 history 路由，刷新时路径是多段的）
    //
    // 注意：part1 原本写的是 '/view/:page/*'，那是 koa-router v7 / path-to-regexp v4 的语法；
    // 本项目用的是 koa-router v12（path-to-regexp v6+），'*' 会抛
    // "Unexpected MODIFIER"，必须写成 '(.*)'
    router.get(
        ['/view/:page', '/view/:page/(.*)'],
        viewController.renderPage.bind(viewController)
    );
}
