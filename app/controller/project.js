module.exports = (app) => {
    const BaseController = require('./base')(app);
    return class ProjectController extends BaseController {
        /**
         * 根据 proj_key 获取单个项目的完整配置（含 menu 树）
         * @param {object} ctx 上下文
         */
        async get(ctx) {
            const { proj_key: projKey } = ctx.request.query;

            const { project: projectService } = app.service;
            const projConfig = projectService.get(projKey);

            if (!projConfig) {
                this.fail(ctx, '获取项目异常', 50000);
                return;
            }

            this.success(ctx, projConfig);
        }

        /**
         * 获取项目列表
         * @param {object} ctx 上下文
         */
        async getList(ctx) {
            const { proj_key: projKey } = ctx.request.query;

            const { project: projectService } = app.service;
            const projectList = projectService.getList({ projKey });

            // 只返回关键字段，避免把整个 menu 树吐给列表接口
            const dtoProjectList = projectList.map(item => {
                const { modelKey, key, name, desc, homePage } = item;
                return { modelKey, key, name, desc, homePage };
            });

            this.success(ctx, dtoProjectList);
        }

        /**
         * 获取所有模型与项目的结构化数据
         * @param {object} ctx 上下文
         */
        async getModelList(ctx) {
            const { project: projectService } = app.service;
            const modelList = await projectService.getModelList();

            const dtoModelList = modelList.reduce((preList, item) => {
                const { model, project } = item;

                const { key, name, desc } = model;
                const dtoModel = { key, name, desc };

                const dtoProject = Object.keys(project).reduce((preObj, projKey) => {
                    const { key, name, desc, homePage } = project[projKey];
                    preObj[projKey] = { key, name, desc, homePage };
                    return preObj;
                }, {});

                preList.push({
                    model: dtoModel,
                    project: dtoProject
                });

                return preList;
            }, []);

            this.success(ctx, dtoModelList);
        }
    }
}
