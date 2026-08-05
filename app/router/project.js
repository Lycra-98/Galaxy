module.exports = (app, router) => {
    const { project: projectController } = app.controller;
    
    // 用户输入 http://ip:port/view/page1 访问页面
    router.get('/api/project/list', app.middlewares.apiParamsVerify ,projectController.getList.bind(projectController));
}
