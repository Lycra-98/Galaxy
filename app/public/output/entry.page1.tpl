<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{{ name }}</title>
    <link href="/static/normalize.css" rel="stylesheet" />
    <link href="/static/logo.png" rel="icon" type="image/x-icon" />
</head>
<body>
    <h1 style="color: blue;">Page1</h1>
    <input id="env" value="{{ env }}" style="display: none;" />
    <input id="options" value="{{ options }}" style="display: none;" />
    <button onclick="handleClick()">发送请求</button>
</body>
<script src="https://unpkg.com/axios@1.6.7/dist/axios.min.js"></script>
<script type="text/javascript">
    try {
        window.env = document.getElementById('env').value;
        window.options = JSON.parse(document.getElementById('options').value);
    } catch (error) {
        console.error(error);
    }
    const handleClick = () => {
        axios.get('/api/project/list').then((res) => {
            console.log(res.data);
        }).catch((err) => {
            console.error(err);
        });
    }

</script>
</html>