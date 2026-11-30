# dsh-prompt-optimizer

在对话输入框的右下角（模型选择器之后、发送键之前）加一个星芒按钮，点一下就把草稿改写成更清晰、更可执行的提示词。改写用的提示词可以在「设置 → 提示词优化」里自己改。

## 行为

- 草稿为空时按钮置灰，提示「先输入内容」。
- 点击后按钮转圈；宿主用当前默认对话模型（`ctx.agentDefaultModel` + `ctx.llm.stream`）按当前提示词改写草稿。
- 成功后直接替换输入框内容（可继续编辑），并短暂提示「已替换为优化后的提示词」；失败时在按钮上方显示原因。

## 自定义提示词

入口：**设置 → 提示词优化**。

- 页面列出插件里所有交给模型的提示词（当前只有「提示词优化」一条），显示「内置 / 自定义」状态、可判定的字数计数。
- 正文是多行文本框，直接编辑后点「保存」立即生效，无需重启插件；点「恢复默认」删除自定义内容并回到内置正文。
- 单条正文上限 **2000 字**，空正文或超长会拒绝保存并提示原因。
- 配置持久化在 `<DSH_HOME>/dsh-prompt-optimizer/prompts.json`，插件重启后仍然生效；没有保存过自定义内容，或配置文件缺失/损坏时，运行时回退到内置默认值，行为与改动前一致。
- 正文里的 `{{user_input}}` 会替换为输入框里的草稿原文；草稿内容按原样传入，不会被当成替换模式。

## 安装

本地目录（开发时）：

```bash
dsh plugin add /path/to/prompt-optimizer
```

公开 Git（市场条目使用的方式）：

```bash
dsh plugin add 'git+https://github.com/<owner>/<repo>.git#<commit>'
```

或在 Harness 插件管理页选择本地目录 / 粘贴同一条 spec 安装。安装后刷新页面即可在输入框右下角看到按钮，并在设置页看到「提示词优化」。

## 发布到插件市场（公开 Git）

DSH 的「发现」页读取用户添加的 format-1 索引。本仓库自带生成脚本，索引里的 Git 源会固定到当前提交：

1. 创建一个公开仓库，把本目录作为仓库根目录推送；
2. 配置 remote：`git remote add origin https://github.com/<owner>/<repo>.git`；
3. 先提交代码，再运行 `node scripts/make-index.mjs`，生成 `market/index.json`（含 `market/icon.svg`）；
4. 提交 `market/` 并推送；脚本会打印安装 spec 和索引 URL（jsDelivr / raw.githubusercontent）；
5. 别人在 **插件 → 发现 → 添加索引源** 粘贴索引 URL，即可搜索并安装。

发布新版本时：改 `version` → 提交代码 → 重新运行脚本 → 提交 `market/` → 推送。索引文件本身不参与安装，指向的是上一个代码提交。

## 接口

宿主在同源下注册以下本地路由：

```
POST /dsh-prompt-optimizer/optimize
  { "text": "草稿" }
-> 200 { "ok": true, "text": "改写后的提示词" }
-> 4xx/5xx { "ok": false, "code": "empty|too-long|no-model|no-llm|no-text|timeout|llm-failed", "message": "..." }

GET  /dsh-prompt-optimizer/prompts
-> 200 { "ok": true, "maxChars": 2000, "prompts": [
     { "id": "optimize", "name": "提示词优化", "text": "当前生效正文",
       "defaultText": "内置正文", "isCustom": false, "description": "..." }
   ] }

POST /dsh-prompt-optimizer/prompts/save
  { "id": "optimize", "text": "新正文" }
-> 200 同 GET；400 { "ok": false, "code": "empty|too-long|unknown-id|invalid" }

POST /dsh-prompt-optimizer/prompts/reset
  { "id": "optimize" }        // 省略 id 则恢复全部
-> 200 同 GET
```

输入上限 8000 字，单次生成超时 45 秒。

## 测试

```bash
npm test
```

覆盖场景：

| 场景 | 断言 |
| --- | --- |
| 未配置 | 运行时取内置默认值，视图 `isCustom: false` |
| 已配置 | 运行时优先取用户正文，`defaultText` 不变 |
| 恢复默认 | 删除覆盖后回到内置正文，且不修改原配置对象 |
| 校验 | 空、超长（2001）、未知标识被拒；2000 字边界通过 |
| 规范化 | 丢弃未知标识、空正文与超长正文 |
| 持久化 | 写入→读回一致；恢复默认后读回内置值 |
| 容错 | 文件缺失或 JSON 损坏时回退默认值 |
| 模板替换 | `$&` 等字符原样保留，占位符被替换 |

## 设计说明

- 按钮只坐在 `conversation.input.activity` 座位（composer 工具行里模型选择器之后、发送键之前的可扩展动作位），不会在别处重复出现。
- 只使用宿主主题 token（`--dsw-alias-*`）着色，不引入任何 Harness Client 包。
- 视觉：无边框、背景全透明、无悬停底色；星芒图标 20×20，热区 32×32。
- 提示词定义集中在 `index.js` 的 `PROMPT_DEFINITIONS`；新增一条会同时出现在设置页和接口里。配置只存用户覆盖值，默认值始终来自代码。
