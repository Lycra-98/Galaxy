module.exports = (app) => {
    const BaseService = require('./base')(app);
    // model 加载器：扫 cwd/model/**/*.js，把 model 与其下的 project 归组
    const modelList = require('../../model/index.js')(app);

    return class ProjectService extends BaseService {
        /**
         * 根据 projKey 获取项目配置（含 menu 树）
         */
        get(projKey) {
            let projConfig;

            modelList.forEach(modelItem => {
                if (modelItem.project[projKey]) {
                    projConfig = modelItem.project[projKey];
                }
            });

            return projConfig;
        }

        /**
         * 获取列表
         * @param {object} param0 projKey 可选：传了就只取该 key 所在模型下的全部项目，不传取全量
         */
        getList({ projKey } = {}) {
            return modelList.reduce((preList, modelItem) => {
                const { project } = modelItem;

                if (projKey && !project[projKey]) {
                    return preList;
                }

                for (const pKey in project) {
                    preList.push(project[pKey]);
                }

                return preList;
            }, []);
        }

        /**
         * 获取所有模型与项目的结构化数据
         */
        async getModelList() {
            return modelList;
        }
    }
}
