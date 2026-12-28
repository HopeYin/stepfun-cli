---
name: stepfun-cli
description: |
  Use when the user wants StepFun (阶跃星辰) audio, search or account-usage capabilities through the `step` / `stepfun` CLI: text-to-speech, audio/dialogue/sound-effect generation, music generation, voice cloning, speech recognition (ASR), web search, image search, or checking Step Plan credits and pay-as-you-go balance. 用户提到“StepFun / 阶跃 语音合成、音乐、音色复刻、语音识别、搜索、查用量/余额/套餐额度”时触发。Not for modifying the CLI's source code or for calling StepFun chat/LLM models.
---

# StepFun CLI

`step`（别名 `stepfun`）是 StepFun Audio、Search 与用量查询的命令行工具。stdout 默认是一条 JSON，错误是写到 stderr 的一条 JSON，适合 Agent 直接解析。

## 1. 确认 CLI 可用

```bash
step --version
```

- 找不到命令时，请用户安装（需要 Node.js 20+）：`npm install -g https://github.com/HopeYin/stepfun-cli/releases/latest/download/stepfun-cli.tgz`，然后重试。
- 如果 `step` 指向别的工具（`step --help` 里没有 `audio` / `search` / `usage`），改用 `stepfun`。

## 2. 检查凭据，不碰 Key

```bash
step auth status
```

- 缺少凭据（退出码 3）时，请用户**自己在终端**运行 `step auth login --profile <profile>`；向导里输入 Key 时不回显。已有默认 Profile 时，登录新 Profile 不会改变默认；需要切换时加 `--use` 或运行 `step auth use <profile>`。
- 不要索要、复述、记录 API Key，也不要把 Key 放进命令行参数。如果用户在聊天里贴了 Key，提醒他作废并换一把新的。
- `verified: false` 只表示登录时没有联网验证，不代表 Key 无效。

四种 Profile（全局选项 `--profile` 或环境变量 `STEPFUN_PROFILE`）：

| Profile | 区域 | 计费 | 说明 |
|---|---|---|---|
| `cn-plan` | 国内 | Step Plan 套餐 | TTS、音频生成、音乐、ASR 走套餐；只支持按量的接口（如网页搜索）自动回退按量，结果标记 `fallbackFrom: "plan"` |
| `global-plan` | 国际 | Step Plan 套餐 | TTS 走套餐；音频生成、音乐、ASR、网页搜索回退按量 |
| `cn-paygo` | 国内 | 按量付费 | 不会自动切到套餐 |
| `global-paygo` | 国际 | 按量付费 | 同上 |

## 3. 选命令

| 需求 | 命令 | 关键约束 | 计费 |
|---|---|---|---|
| 查套餐额度和余额 | `step usage [--only plan\|balance]` | 一端失败时 `complete:false`，另一端照常返回 | 不计费 |
| 语音合成 | `step audio tts --text … --voice … --out x.mp3` | 文本 ≤1000 字；`--out` 与 `--return-url` 二选一 | 计费 |
| 对话/音效/环境音 | `step audio generate --text …\|--scripts-file … --out x.mp3` | 多角色用 `--roles-file` + `--scripts-file`（JSON 数组）；`()` 写语气、`[]` 写音效；`--speaker` 需配 `--roles-file`；scripts ≤1000 字 | 计费 |
| 音乐 | `step audio music submit --caption … --wait --out x.mp3` | 不加 `--wait` 只返回 `task_id`，再用 `music query --task-id`；提交结果带 `fallbackFrom` 时改用同区域按量 Profile 查询 | 计费 |
| 音色复刻 | `step audio voice clone --file sample.mp3 --text "原文"` | 样本 5–18 秒 mp3/wav；可加 `--model stepaudio-3-tts` | 计费，约 10 元／个 |
| 音色列表 | `step audio voice list --limit 50` | `--limit` 1–100 | 不计费 |
| 语音识别 | `step audio transcribe --file a.mp3` | mp3/wav/ogg/opus/flac/m4a/aac/webm，不支持裸 pcm，<100 MB；`--hotwords '["词1","词2"]'` | 计费 |
| 网页搜索 | `step search web "关键词" --n 5` | `--n` 1–20；`--category` programming/research/gov/business | 计费 |
| 文搜图 | `step --profile cn-plan search image "故宫"` | 只支持 Plan Profile | 计费 |

每条命令的完整参数用 `step <命令> --help` 查，不要猜参数名。

## 4. 执行

1. 全局选项放在子命令**前面**：`step --profile cn-plan --dry-run audio tts …`。
2. **会计费的请求先 dry-run**：加 `--dry-run` 运行，它不联网、不读文件，只打印将要发出的方法、URL 和请求体。把关键信息给用户看，得到明确同意后再去掉 `--dry-run` 真实执行。`usage`、`voice list`、`auth` 不计费，可以直接运行。
3. 输出文件已存在时 CLI 会拒绝覆盖；只有用户明确要求才加 `--force`。
4. 生成失败**不要自动重试或换 Profile 重试**，以免重复扣费；先报告错误，由用户决定。
5. 需要给人看的结果用 `--output text`；要自己解析时保持默认 JSON。

## 5. 读结果与错误

| 退出码 | 含义 | 处理 |
|---|---|---|
| 0 | 成功 | 解析 stdout JSON |
| 2 | 参数、通道或配置错误 | 根据 `message` 修正命令或换 Profile |
| 3 | 缺少凭据 | 引导用户运行 `step auth login` |
| 4 | API 或业务失败 | 报告 `type`、`status`、`retryable`、`details` |
| 5 | 网络错误或超时 | 音乐任务已提交时保留 `task_id`，用 `music query` 继续 |
| 1 | 内部错误 | 报告脱敏后的 stderr |

- 音乐接口 HTTP 200 但 `status: "FAILED"` 也是失败。
- `usage` 的 `plan.allowed: false` 加上 `no_active_subscription` 表示账户没有有效套餐，属于正常结果。国内 Credit 换算是 1,000,000 Credit = ¥1；国际站不返回币种，`currency` 为 `null`。

## 6. 回复用户

- 说明用了哪个 Profile、是否发生 Plan → 按量回退、输出文件路径和关键结果字段。
- 没有真实执行时，明确说明“尚未真实调用”，并给出可直接运行的命令。
- 永远不输出 API Key、`Authorization` 头或完整配置文件内容。

## 平台差异

- PowerShell：JSON 参数用单引号包住，例如 `--hotwords '["阶跃星辰"]'`；Windows PowerShell 5.1 传给外部程序时会吃掉内部双引号，遇到时改用 `--scripts-file` 之类的文件参数，或用 PowerShell 7。
- macOS / Linux：照常使用单引号；配置文件位于 `~/.stepfun/config.json`，Windows 位于 `%USERPROFILE%\.stepfun\config.json`。
