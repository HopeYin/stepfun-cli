# 验证记录

验证时间：2026-11-29。环境：Windows 11、Node.js 26.8.1。本文不记录 API Key。

## 自动化检查

| 检查 | 实际结果 |
|---|---|
| `npm test` | 12 个测试文件，85/85 通过 |
| `npm run typecheck` | 通过，无 TypeScript 错误 |
| `npm run lint` | 通过，无 ESLint 错误 |
| `npm run build` | 通过，生成 `dist/index.js` 与 source map |
| 完整 `npm audit` | 0 vulnerabilities |
| `npm pack --dry-run --json` | 通过；仅包含 dist、README、LICENSE 与 package.json |

## 打包产物 smoke test

- `node dist/index.js --version` 输出 `0.1.0`。
- 根命令、Audio、Search、Music help 均正常。
- 四种 Profile 的 dry-run 使用各自正确的国内/国际、Plan/按量 Root。
- Plan Profile 下，音频生成、ASR、网页搜索 dry-run 均使用 `https://api.stepfun.com/v1`。
- Plan Profile 下，音色复刻 dry-run 第一步为按量 `/v1/files`，第二步为 Plan `/step_plan/v1/audio/voices`。
- Plan TTS dry-run 默认模型为 `stepaudio-2.5-tts`。
- 空配置且无环境 Key 时退出码为 3，stderr 为单个 JSON 错误对象。
- 构建文件首行保留 `#!/usr/bin/env node`。

## 真实本地 HTTP 端到端

开发期间用一个本地冒烟脚本（未随仓库发布）启动仅监听 `127.0.0.1` 的临时 HTTP 服务，再启动打包后的 CLI 子进程：

- TTS：真实 HTTP POST，接收 4 字节二进制并保存，stdout JSON 的 `bytes=4`。
- 网页搜索：真实 HTTP POST，默认移除 `content`，输出 `count=1`。
- 结果：`dist-local-http-e2e: PASS (TTS binary + web search)`。

## StepFun 线上小样本验证

为遵守“Plan 优先、按量节省”，只执行了短文本和单条搜索，没有运行音乐或音频生成。

| 请求 | 实际结果 |
|---|---|
| `cn-plan` TTS，`stepaudio-3-tts` | HTTP 404 `model_invalid`，未生成音频 |
| `cn-plan` TTS，`stepaudio-2.5-tts` | 成功，`output/hello-plan.mp3`，29,868 字节 |
| `cn-plan` TTS，省略 `--model` | 成功，`output/hello-plan-default.mp3`，32,556 字节，自动选择 2.5 |
| `cn-plan` ASR，`/step_plan/v1/audio/transcriptions` | HTTP 404，确认不能沿用 Plan 路径 |
| `cn-paygo` ASR，同一个短 MP3 | 成功返回转写文本 |
| `cn-paygo` 网页搜索，`n=1` | 成功返回 1 条结果 |
| `cn-plan` 文搜图，“故宫”与“猫”，各 `topk=1` | 均为 `code=0`、`count=0`；端点可访问但未返回图片 |

线上输出保存在 `output/`；该目录已加入 `.gitignore`。

## 自审与路由回归

- 独立审查 Agent 超时后停止，最终采用作者自审，不能视为独立审查通过。
- 首轮 10 个回归测试覆盖 logout Profile、原生采样率、轮询参数和输出预检，均先失败后修复。
- 新一轮路由测试覆盖 Plan → 按量回退、国际 Root、Plan 默认 TTS、ASR 回退和音色复刻分通道，均先失败后修复。
- 不在失败的生成请求后自动换通道重试。

## 未覆盖范围

- 未真实调用音频生成、音乐生成或音色复刻，避免不必要的按量支出。
- 未验证国际 Step Plan、国际按量和跨区凭据。
- 音色复刻的“按量上传 + Plan 创建”跨通道流程只有 mock 与 dry-run 验证。
- 当前只有 Node.js 26；Node.js 20 是构建目标，但未在该运行时实测。
