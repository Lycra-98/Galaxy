module.exports = (app, router) => {
    const { project: projectController } = app.controller;

    // 注意：apiParamsVerify 已经在 app/middleware.js 里全局挂载，
    // 这里不再逐条路由单独挂，否则会重复校验
    router.get('/api/project', projectController.get.bind(projectController));
    router.get('/api/project/list', projectController.getList.bind(projectController));
    router.get('/api/project/model_list', projectController.getModelList.bind(projectController));
}
