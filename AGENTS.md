# 项目约定

## SDD 文档语言（`spec.md` / `plan.md` / `tasks.md`）

凡是生成或更新本项目下的 `spec.md`、`plan.md`、`tasks.md`（分布在 `sdd/`、`specs/`、`.specify/`），一律遵守以下五条：

1. **正文用中文**。需求描述、验收场景、假设、说明性文字全部中文。

2. **章节标题保留英文，并在其后附中文对照**：

   ```markdown
   ## User Scenarios & Testing <!-- 用户场景与测试 -->

   ### User Story 1 - 业务仓不改一行就能启动（Priority: P1）
   ```

   原因：Spec Kit 的技能与模板以英文标题定位章节。脚本不解析标题，但换会话、换 AI 工具时英文锚点是唯一可靠的对接点。

3. **编号保持 ASCII 原样**：`FR-001`、`SC-001`、`T001`、`[P]`、`US1`、`CHK001`。
   这些是跨文档追溯（trace）的键，翻译即断链。

4. **文件名保持英文**：`spec.md`、`plan.md`、`tasks.md`。
   参考：`check-prerequisites.ps1` 等脚本按文件名硬匹配（实测引用次数 `spec.md` 7 处、`plan.md` 8 处、`tasks.md` 11 处）。

5. **`Given/When/Then` 可写作「给定 / 当 / 则」**，但必须保留三段式结构。

### 反例

- ❌ 只写中文标题：`## 用户场景与测试`（缺英文锚点）→ 换 AI 工具时对不上章节
- ❌ 翻译编号：`需求-001` → 与 `tasks.md` 的追溯断开
- ❌ 翻译文件名：`规格.md` → 脚本找不到文件

### 不要把语言问题下到模板层

不要为了让输出是中文而修改 `.specify/templates/`。那样做会：
- 永久遮蔽官方模板（`overrides/` 优先级最高）
- 在 `specify self upgrade` 后静默失效

语言在提示层解决（即本文件），不进入模板层。
