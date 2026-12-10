<!DOCTYPE html>
<html lang="en" class="dark">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{{ name }}</title>
    <link href="/static/normalize.css" rel="stylesheet" />
    <link href="/static/logo.png" rel="icon" type="image/x-icon" />
</head>
<body style="margin: 0;">
    <div id="root"></div>
    <!-- 三个隐藏 input 是「服务端 → 客户端」的传值通道：
         projKey 供 curl.js 给 /api/proj/* 自动附加 proj_key 头
         env    供前端判断环境
         options 是 serverStart(options) 的原始对象 -->
    <input id="projKey" value="{{ projKey }}" style="display: none;" />
    <input id="env" value="{{ env }}" style="display: none;" />
    <input id="options" value="{{ options }}" style="display: none;" />
</body>
<script type="text/javascript">
    try {
        window.projKey = document.getElementById('projKey').value;
        window.env = document.getElementById('env').value;
        window.options = JSON.parse(document.getElementById('options').value);
    } catch (error) {
        console.error(error);
    }
</script>
</html>
