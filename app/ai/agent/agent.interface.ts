/**
 * Agent 定义 —— 纯声明。
 *
 * 只描述「用哪些技能/工具、用什么提示词、用哪个模型」，
 * **不含任何执行逻辑**（执行在 runtime 里，T5 起）。
 *
 * 提示词两种写法，二选一：
 *   prompt       直接内联字符串
 *   promptFile   指向一个文件（把长提示词放在 app/prompts 里，不进声明）
 * 扫描器会把 promptFile 解析成文本，填进 prompt；两个都没给就报错跳过。
 */
export interface AgentDefinition {
  name: string;
  /** 引用的技能名（对应 skill 注册表里的 name）。 */
  skills: string[];
  /** 引用的工具名（对应 tool 注册表里的 name）。 */
  tools: string[];
  /** 内联提示词。与 promptFile 二选一。 */
  prompt?: string;
  /** 提示词文件路径（相对业务根或绝对路径）。扫描时会解析成 prompt。 */
  promptFile?: string;
  /** 使用哪个模型（配置里的键）；不填用 ai.llm.default。 */
  model?: string;
}
