module.exports = {
    // 取单个项目配置：proj_key 必填
    '/api/project': {
        get: {
            query: {
                type: 'object',
                properties: {
                    proj_key: {
                        type: 'string'
                    }
                },
                required: ['proj_key']
            }
        }
    },
    // 项目列表：proj_key 可选（不传就是全量）
    '/api/project/list': {
        get: {
            query: {
                type: 'object',
                properties: {
                    proj_key: {
                        type: 'string'
                    }
                }
            }
        }
    },
    // 模型清单：无参数
    '/api/project/model_list': {
        get: {}
    }
}
