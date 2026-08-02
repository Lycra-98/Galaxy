const glob = require('glob');
const path = require('path');
const { sep } = path;

/**
 * extend loader
 * @param {obejct} app Koa 实例
 * 
 * 加载所有 extend，可通过'app.extend.${文件}'访问
 * 
    例子:
    app/extend
        |
        | ———— custom-extend
     => app.extend.customExtend
 */
module.exports = (app) => {
    // 读取app/extend/** */.js下所有的文件
    const extendPath = path.resolve(app.businessPath, `.${sep}extend`);
    const fileList = glob.sync(path.resolve(extendPath, `.${sep}**${sep}**.js`), { windowsPathsNoEscape: true });

    //  遍历所有文件目录，把内容加载到 app.controllers下
    fileList.forEach((file) => {
        // 提取文件名称
        let name = path.resolve(file);
        // 截取路径 app/extend/customn-extend.js => customn-extend
        name = name.substring(name.lastIndexOf(`extend${sep}`) + `extend${sep}`.length, name.lastIndexOf('.'));

        // 把'-'统一改为驼峰命名，customn-extend => customnExtend
        name = name.replace(/[_-][a-z]/ig, (s) => s.substring(1).toUpperCase());

        // 过滤app已经存在的key
        for (const key in app) {
            if (key === name) {
                console.log(`[extend load error] name:${name} is already in app`);
                return;
            }
        }
        // 挂载extend到app上
        app[name] = require(path.resolve(file))(app);
    });
}
