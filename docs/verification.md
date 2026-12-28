# 验证记录

## 2026-12-28 国内双通道真实调用

使用真实套餐 Credit 与按量余额，每个模型用短样本调用。“直连”表示 CLI 没有对应命令，用临时脚本直接请求接口。

| 能力 | 模型 | 方式 | `cn-plan` | `cn-paygo` |
|---|---|---|---|---|
| 语音合成 | `stepaudio-3-tts`、`stepaudio-2.5-tts` | CLI | 成功 | 成功 |
| 语音合成 | `step-tts-2`、`step-tts-mini` | CLI | 404 `model_invalid` | 成功 |
| 合成：SSE + 字幕、下载 URL | `stepaudio-3-tts` | CLI | 修复后成功 | 修复后成功 |
| 合成：已有复刻音色 | `stepaudio-3-tts` | CLI | 成功 | 成功 |
| 新建复刻音色（按量上传 + Plan 创建） | `stepaudio-3-tts` | CLI | 成功，扣套餐约 10 元 | 未测（创建） |
| 流式合成（WebSocket） | `stepaudio-3-tts`、`stepaudio-2.5-tts` | 直连 | 成功 | 成功 |
| 音频生成 | `stepaudio-3-gen` | CLI | 成功 | 成功 |
| 音乐生成（纯音乐） | `stepaudio-3-music` | CLI | 成功，约 50 秒 | 成功，约 50 秒 |
| 音频转写 | `stepaudio-3-asr-max` | CLI | 成功 | 成功 |
| 音频转写 | `stepaudio-2.5-asr`、`step-asr` | CLI | 未测（CLI 回退按量） | 成功 |
| SSE 识别 | `stepaudio-3-asr-max`、`stepaudio-3-asr`、`stepaudio-2.5-asr` | 直连 | 成功 | 成功 |
| SSE 识别 | `stepaudio-2-asr-pro` | 直连 | 404 `model_invalid` | 成功 |
| 异步文件转写 | `stepaudio-3-asr`、`stepaudio-2.5-asr` | 直连 | 成功 | 成功 |
| 异步文件转写 | `step-asr-1.1` | 直连 | 404 `model_invalid` | 404 `model_invalid` |
| 双向流式识别 | `stepaudio-2.5-asr-stream` | 直连 | 握手 404 | 成功 |
| 语音对话（文本、语音输入） | `stepaudio-3-chat`、`stepaudio-2.5-chat` | 直连 | 成功 | 成功 |
| 语音对话 | `step-audio-r1.5` | 直连 | 404 `model_invalid` | 成功 |
| 语音对话 | `step-audio-2` | 直连 | 404 `model_invalid` | 400，模型不存在或无权限 |
| 实时语音 | `stepaudio-3-realtime`、`stepaudio-2.5-realtime` | 直连 | 成功 | 成功 |
| 网页搜索 | — | CLI | 成功（回退按量） | 成功 |
| 文搜图 | — | CLI | 请求成功，结果 0 条 | 不支持 |

- `stepaudio-3-chat` 会先输出推理内容；`max_tokens` 为 200 时回复可能为空，2000 时正常。
- 实测发现并修复两个 CLI 问题：`--stream` 不识别真实 SSE 事件；`--return-url` 因同时发送 `stream_format` 被拒绝。
- 未测：在按量通道新建音色、翻唱与清唱配乐、国际站。

## 2026-12-28 全功能补测

补测之前没覆盖的参数、模型和复刻。套餐约花 3.8 元；按量通道约花 10.55 元，其中 10 元是复刻（余额 55.15 → 44.60）。所有语音都转回文字核对过。

**合成（`audio tts`）**

| 项目 | 结果 |
|---|---|
| `--instruction`、`--speed 0.6`、`--volume 0.4` | 都生效：时长 5.1 秒对 8.7 秒，音量约低 8 dB |
| `--sample-rate 8000`、wav 48 kHz、flac、opus | 成功 |
| `--text-normalization enhanced`、`--markdown-filter` | 生效：日期金额按中文读；Markdown 符号不读出来 |
| `--return-url --timestamp` | 成功，返回字幕 |
| 按量：`step-tts-vivid`、`step-tts-2`、`step-tts-mini`、`stepaudio-2.5-tts` | 成功 |

**音乐（`audio music`）**，每首 25～160 秒

| 项目 | 结果 |
|---|---|
| 带歌词的歌、歌词文件、服务端自动写词、`--lyrics-rewrite`、`--disable-caption-rewrite` | 成功；自动写词和改写歌词会在结果里返回新歌词 |
| 翻唱（`music_cover`），参考歌曲用上一首生成的歌 | 成功 |
| 清唱配乐（`vocal_to_music`） | 成功。第一次在 6 个任务并发时读取响应超时，被误报成内部错误，已修复 |
| 采样率、码率、temperature、top-k、top-p、重复惩罚、`--max-tokens` | 接口都接受；`--max-tokens 2000` 仍生成了 55 秒 |
| 提交后不等待，再用 `music query` 单次查询或 `--wait` 等待 | 成功 |
| 按量：`stepaudio-3-music-preview` | 成功 |

**识别（`audio transcribe`）**

| 项目 | 结果 |
|---|---|
| `--hotwords` | 生效：人名从“赵奕恒、欧阳希兰”纠正为“赵翊珩、欧阳曦岚” |
| ogg、flac、opus、m4a、aac、webm | 成功。修复前 CLI 会直接拒绝 flac、opus、m4a 等格式 |
| 裸 pcm | 套餐和按量的所有模型都拒绝；CLI 改为发请求前报错 |
| 套餐指定 `stepaudio-2.5-asr` | 自动走按量，成功 |
| 按量：`step-asr`、`step-asr-1.1-stream`、`stepaudio-2-asr-pro`、`stepaudio-3-asr` | 成功 |

**其他**

| 项目 | 结果 |
|---|---|
| 生成：按量 `stepaudio-3.0-gen`、`stepaudio-3-gen-preview` | 成功 |
| 对话（直连）：`step-audio-2-mini`（含语音输入）、`step-audio-r1.1`、`step-audio-r1.5`、`stepaudio-3-chat-preview`（含语音输入） | 成功；`step-audio-r1.5` 自称“Claude”，是模型自身的问题 |
| 对话：`step-audio-2-think` | 404 `model_invalid` |
| 实时（直连 WebSocket）：`stepaudio-3-realtime`、`stepaudio-3-realtime-preview` | 成功，有文字和音频 |
| 流式识别（直连 WebSocket）：`step-asr-1.1-stream` | 握手成功 |
| 搜索：`--category`、`--include-content`、`--raw`、文本输出 | 成功 |
| 文搜图 | 官方示例“故宫”也返回 0 张，问题在服务端；按量通道 404 |
| `usage --only plan`、`--only balance`、`--raw`、文本输出 | 成功 |
| `voice list --order`、`--after`、`--before` | 成功 |
| 复刻：按量用 `step-tts-2` 新建一个音色（10 元） | 成功；这个音色在 `step-tts-2`、`step-tts-mini`、`stepaudio-2.5-tts`、`stepaudio-3-tts` 上都能合成，套餐通道也能用 |

至此，CLI 的全部命令和参数都在国内两个通道真实跑过。国际站没有测：国际账户余额为 0，也没有套餐。

## 2026-12-28 音频生成专项

`stepaudio-3-gen` 在 `cn-plan` 跑了 21 个场景，套餐约花 0.7 元；`cn-paygo` 只做了一次短测，成功。每段语音都转回文字核对。

| 场景 | 结果 |
|---|---|
| 官方示例：机场三角色 + 引擎音效 + 场景说明 | 成功，14.7 秒，台词识别完整 |
| 只传 `--instruction` 的纯环境音、只有 `[]` 的音效加背景音乐 | 成功，没有人声 |
| 清唱、四川话、粤语、英文双人对话 | 成功，内容识别正确 |
| 笑声、深呼吸、叹气，吵架情绪、三段长旁白（34 秒） | 成功 |
| mp3、flac、opus、pcm（16k） | 成功，文件可正常解码 |
| wav | 修复前 400；去掉 `stream_format` 后成功（48 kHz） |
| `--speed 0.5`／`2`、`--volume 0.3`、`--text-normalization enhanced` | 生效：时长 8.0 秒对 2.4 秒；音量约低 8 dB；日期、价格按中文读法读出 |
| `--speaker` 不配角色 | 接口 400；CLI 现在会在发请求前报参数错误 |
| `scripts` 超 1000 字、`instruction` 超 500 字 | 接口 400，与文档一致 |
| 直连：SSE、返回下载链接 | 成功，SSE 事件格式与语音合成相同；CLI 尚未提供这两种模式 |
| 直连：`pronunciation_map` 注音 | 接口接受，但读成了拼音字母，不可靠 |
| 直连：传入文档说不支持的 `voice` | 没有报错，照常生成 |

修复后复验：`audio tts` 的 wav、mp3、SSE、下载链接都成功。

## 2026-11-29 历史记录

> 国内 Step Plan 自 2026-12-28 起支持 StepAudio 3，以下路由和 404 结论已过时。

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
