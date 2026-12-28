# StepFun CLI（非官方）

一个 **AI Agent 优先**的 StepFun 命令行工具。基于 StepFun 官方 API 实现，不修改 Claude Code、Codex 等其他 Agent 的配置。

- Node.js 20+，TypeScript，单一可执行入口：`step` / `stepfun`
- 默认输出单条 JSON；诊断与错误写 stderr
- 四种 API Key Profile：国内/国际 × Step Plan/按量付费
- Audio：TTS、音频生成、音乐生成、音色复刻、ASR
- Search：网页搜索、文搜图
- Usage：Step Plan 套餐 Credit 与按量账户余额查询
- 支持 `--dry-run`、超时、文件防覆盖、结构化错误

> 本项目不是阶跃星辰官方产品。真实生成可能计费；CLI 不会对失败的生成请求自动重试。Plan Profile 优先使用套餐，仅按量接口会明确回退并在结果中标记 `fallbackFrom: "plan"`。

## 安装

需要 [Node.js](https://nodejs.org/) 20 或更高版本。Windows、macOS、Linux 都可以用，CI 在三个系统上分别用 Node 20 和 22 测试。

```bash
npm install -g https://github.com/HopeYin/stepfun-cli/releases/latest/download/stepfun-cli.tgz
step --version
```

安装后有两个等价命令：`step` 和 `stepfun`。如果你装过 smallstep 的证书工具 `step`，两者会重名，请改用 `stepfun`。

> 不要用 `npm install -g github:HopeYin/stepfun-cli`：npm 11 起全局安装默认不运行构建脚本，装出来的命令不能用。Release 里的安装包已经构建好，不需要运行脚本。

升级：重新运行上面的安装命令。卸载：`npm uninstall -g stepfun-cli`。

### 从源码安装

```bash
git clone https://github.com/HopeYin/stepfun-cli.git
cd stepfun-cli
npm install      # 会自动构建 dist/
npm link         # 把 step / stepfun 链接到全局
```

不想链接全局命令时，可直接运行 `node dist/index.js --help`。

### 给 AI Agent 装 Skill

仓库自带 [skills/stepfun-cli/SKILL.md](skills/stepfun-cli/SKILL.md)，告诉 Agent 何时、如何安全地调用这个 CLI（先 dry-run、不碰 Key、不自动重试计费请求）。

- Claude Code：把 `skills/stepfun-cli` 整个文件夹复制到 `~/.claude/skills/`（所有项目可用）或项目里的 `.claude/skills/`。
- 其他支持 `SKILL.md` 的 Agent：复制到它的 skills 目录。

npm 全局安装后 Skill 也在安装目录里，可以这样找到：

```bash
echo "$(npm root -g)/stepfun-cli/skills/stepfun-cli"
```

### 各系统注意事项

- 配置文件：macOS/Linux 在 `~/.stepfun/config.json`（权限 600），Windows 在 `%USERPROFILE%\.stepfun\config.json`。
- Windows PowerShell 5.1 传 JSON 参数给外部程序时会丢掉里面的双引号；遇到 `--hotwords '["词"]'` 报错时，改用 PowerShell 7，或在 cmd 里写成 `--hotwords "[\"词\"]"`。macOS/Linux 的 bash/zsh 用单引号即可。
- macOS/Linux 全局安装报 `EACCES` 时，不要用 `sudo`，用 nvm、fnm 等版本管理器安装 Node。

## 四种 Profile

| Profile | 区域 | 计费通道 | API Root |
|---|---|---|---|
| `cn-plan` | 国内 | Step Plan | `https://api.stepfun.com/step_plan/v1` |
| `global-plan` | 国际 | Step Plan | `https://api.stepfun.ai/step_plan/v1` |
| `cn-paygo` | 国内 | 按量付费 | `https://api.stepfun.com/v1` |
| `global-paygo` | 国际 | 按量付费 | `https://api.stepfun.ai/v1` |

四种方式都使用 `Authorization: Bearer <API_KEY>`，不是四套 OAuth。

### 登录与切换

```powershell
step auth login --profile cn-plan --api-key "你的国内套餐 Key"
step auth login --profile global-plan --api-key "你的国际套餐 Key"
step auth login --profile cn-paygo --api-key "你的国内按量 Key"
step auth login --profile global-paygo --api-key "你的国际按量 Key"
```

- 登录只保存本地配置，**不发起联网验证**。
- 第一次登录的 Profile 会成为默认；之后再登录别的 Profile 只保存 Key，**不改变默认**，避免悄悄换到另一个计费通道。要同时设为默认，加 `--use`，或之后运行 `step auth use`。
- 在交互终端直接运行 `step auth login` 可进入向导，Key 输入不回显。
- `auth status` 仅显示脱敏的本地状态，也不联网。

```powershell
step auth status
step auth use cn-paygo
step auth logout --profile cn-plan
```

配置位于 `~/.stepfun/config.json`。可用 `STEPFUN_CONFIG_DIR` 隔离配置，特别适合测试和 CI。

### 环境变量

| 变量 | 用途 |
|---|---|
| `STEPFUN_PROFILE` | 选择四种 Profile 之一 |
| `STEPFUN_API_KEY` | 通用 Key |
| `STEPFUN_CN_PLAN_API_KEY` | 国内 Step Plan 专用 Key |
| `STEPFUN_GLOBAL_PLAN_API_KEY` | 国际 Step Plan 专用 Key |
| `STEPFUN_CN_PAYGO_API_KEY` | 国内按量专用 Key |
| `STEPFUN_GLOBAL_PAYGO_API_KEY` | 国际按量专用 Key |
| `STEPFUN_BASE_URL` | 覆盖完整 API Root（包含 `/v1`） |
| `STEPFUN_OUTPUT` | `json` / `text` |
| `STEPFUN_TIMEOUT` | 请求超时秒数，默认 300 |
| `STEPFUN_CONFIG_DIR` | 配置目录 |
| `STEPFUN_VERBOSE=1` | 输出脱敏 HTTP 方法与状态 |

Key 优先级：命令行 `--api-key` > Profile 专用环境变量 > 通用环境变量 > 本地配置。

## 通道路由：Plan 优先，按量节省

- `cn-plan` / `global-plan`：双通道能力走 Plan；文档仅支持按量的接口直接使用同区域按量 Root，回退结果标记 `channel: "paygo"` 与 `fallbackFrom: "plan"`。
- `cn-paygo` / `global-paygo`：显式强制按量，不自动切换到 Plan。
- 不会在生成失败后自动换通道重试，避免重复计费。

| 功能 | 按量 Profile | `cn-plan` | `global-plan` |
|---|---|---|---|
| TTS | 默认 `stepaudio-3-tts` | 走 Plan，默认 `stepaudio-3-tts` | 走 Plan，默认 `stepaudio-2.5-tts` |
| 音频生成 | 支持 | 走 Plan（`stepaudio-3-gen`） | 回退按量 |
| 音乐生成 | 支持 | 走 Plan（`stepaudio-3-music`） | 回退按量 |
| 音色复刻 | 按量上传与创建 | 按量上传，Plan 创建 | 按量上传，Plan 创建 |
| ASR | 默认 `stepaudio-2.5-asr` | 走 Plan，默认 `stepaudio-3-asr-max` | 回退按量 |
| 网页搜索 | 支持 | 回退按量 | 回退按量 |
| 文搜图 | 拒绝 | 支持 | 支持 |

国内 Step Plan 自 2026-12-28 起[支持 StepAudio 3 系列](https://platform.stepfun.com/docs/zh/announcements/step-plan-stepaudio-3)，国际站尚无对应公告。在 `cn-plan` 下为音频生成、音乐或 ASR 指定表中以外的模型时，仍回退按量。

## Audio

### TTS

```powershell
step audio tts --text "你好，小曦" --voice "cixingnansheng" --out "speech.mp3"
```

默认格式 mp3；默认模型为 `stepaudio-3-tts`（`global-plan` 为 `stepaudio-2.5-tts`），也可用 `--model` 显式覆盖。成功 stdout 示例：

```json
{"path":"speech.mp3","bytes":12345,"format":"mp3","model":"stepaudio-3-tts","voice":"cixingnansheng","profile":"cn-paygo"}
```

常用参数：`--speed 1.0`、`--volume 1.0`、`--sample-rate 24000`、`--instruction "平静温柔"`、`--response-format wav`。

SSE 与逐词字幕：

```powershell
step audio tts --text "你好" --voice "cixingnansheng" --stream --timestamp --out "speech.mp3" --subtitles-out "subtitles.json"
```

返回 12 小时下载 URL，不保存音频：

```powershell
step audio tts --text "你好" --voice "cixingnansheng" --return-url
```

### 音频生成

```powershell
step audio generate --text "(平静地) 你好" --instruction "远处有雨声" --out "scene.mp3"
```

复杂脚本使用 JSON 文件：

```powershell
step audio generate --scripts-file "scripts.json" --roles-file "roles.json" --out "scene.wav" --response-format wav
```

- `scripts.json`：`[{"speaker":"Narrator","text":"你好"}]`
- `roles.json`：`[{"name":"Narrator","description":"平静的成年旁白"}]`
- 默认模型 `stepaudio-3-gen`，任务 `text_to_audio`。
- 台词里的 `()` 写语气和情绪，`[]` 写音效或背景音乐，例如 `{"text":"[远处寺庙的钟声]"}`；纯音效可以不写 `speaker`，也可以只传 `--instruction`。
- 长度上限：`scripts` 合计 1000 字，`roles` 和 `--instruction` 各 500 字，超出时接口返回 400。
- `--speaker` 必须配合 `--roles-file`，并且要和其中某个 `name` 一致。
- 支持 mp3、wav、flac、opus、pcm；实测可以生成方言、英文、清唱、笑声和叹气，`--speed`、`--volume`、`--text-normalization enhanced` 都会生效。
- CLI 目前只保存直接返回的音频；接口也支持 SSE 流式和返回下载链接，CLI 还没有对应参数。

### 音乐生成

异步提交：

```powershell
step audio music submit --caption "温暖的 R&B，夜晚氛围" --response-format mp3
```

提交并等待、保存：

```powershell
step audio music submit --caption "古筝与笛子，温暖空旷" --instrumental --response-format mp3 --wait --out "music.mp3"
```

查询已有任务：

```powershell
step audio music query --task-id "task-id" --wait --out "music.mp3"
```

- 默认每 5 秒轮询，最长等待 900 秒；`--poll-interval`、`--wait-timeout` 可调整。
- `music query` 按当前 Profile 选择通道。提交结果带 `fallbackFrom: "plan"` 时，任务在按量通道，请用同区域的按量 Profile 查询，例如 `step --profile cn-paygo audio music query …`。
- `music_cover` 需要 `--lyrics` 与 `--song-audio`。
- `vocal_to_music` 需要 `--lyrics` 与 `--vocal-audio`。
- HTTP 200 但 `status=FAILED` 同样返回失败，并保留 `error.stage`。

### 音色复刻

```powershell
step audio voice clone --file "voice.mp3" --text "源音频对应的文本"
```

CLI 自动完成：

1. 通过按量接口上传 mp3/wav，`purpose=storage`，取得 `file_id`。
2. 按当前 Profile 创建复刻音色（Plan Profile 使用 Plan），返回可传给 `audio tts --voice` 的 ID。

默认复刻模型为 `stepaudio-2.5-tts`，可用 `--model stepaudio-3-tts` 指定官方推荐的新模型。每新建一个音色约收 10 元。

源音频应为 **5–18 秒**；时长由服务端校验。查询已复刻音色：

```powershell
step audio voice list --limit 50 --order desc
step audio tts --text "使用复刻音色" --voice "返回的 voice-id" --out "cloned.mp3"
```

### ASR

```powershell
step audio transcribe --file "meeting.mp3" --hotwords '["阶跃星辰","小曦"]'
step --output text audio transcribe --file "meeting.wav"
```

- `cn-plan` 默认模型 `stepaudio-3-asr-max`，其他 Profile 默认 `stepaudio-2.5-asr`。
- 支持 mp3、wav、ogg、opus、flac、m4a、mp4、aac、webm、mpeg、mpga，文件必须小于 100 MB；接口不接受裸 pcm，需要先转成 wav。
- 首版是一次性整段转写，不包含进阶说话人分离和时间戳接口。

## Search

### 网页搜索

```powershell
step search web "StepFun API" --n 5 --category programming
```

默认精简结果，去掉大段 `content`：

```json
{"query":"StepFun API","category":"programming","count":1,"results":[{"position":1,"title":"...","url":"...","snippet":"..."}]}
```

需要正文或原始响应：

```powershell
step search web "StepFun API" --include-content
step search web "StepFun API" --raw
```

### 文搜图（仅 Step Plan）

```powershell
step --profile cn-plan search image "故宫" --topk 5
step --profile global-plan search image "故宫" --topk 5
```

截至 2026-12-28，国内套餐的文搜图接口能正常响应，但连官方文档的“故宫”示例也返回 0 张图，问题在服务端。

`block=true` 会作为正常审核结果返回，不冒充传输错误。图片版权属于原网站，接口不提供商业使用授权。

## 用量查询

```powershell
step usage                  # 同时查询套餐 Credit 与按量余额
step usage --only plan      # 只查 Step Plan 套餐
step usage --only balance   # 只查按量账户余额
step --output text usage    # 人读摘要
```

- 同一把 Key 同时请求 `GET /step_plan/v1/usage` 与 `GET /v1/accounts`，两者彼此独立、**不相加**。查询不计费。
- 输出 `complete: true/false`：一端失败时保留另一端结果，并在 `errors` 中给出失败原因；两端都失败才以退出码 4 报错。
- 国内 Plan Credit 按 1,000,000 Credit = ¥1 附带 `cny` 换算；余额币种为 CNY。
- 国际 Profile 使用 `https://api.stepfun.ai` 上的相同路径，已实测两端都可用。国际接口不返回币种，CLI 也不做人民币换算，因此 `currency` 为 `null`。
- 没有有效套餐时，`plan.allowed` 为 `false`，`notes` 中会出现 `no_active_subscription`；这属于正常查询结果。
- `--raw` 附带原始响应，方便接口结构变化时排查。

## Agent 使用约定

- 默认 `--output json`；需要人读文本时显式 `--output text`。
- stdout 不输出进度、Key、音频 Base64 或日志；`--verbose` 只写 stderr。
- 音频文件默认不覆盖；确认需要覆盖时加 `--force`。
- 预览请求且不读文件、不联网：

```powershell
step --dry-run audio generate --text "你好" --out "x.mp3"
step --dry-run audio voice clone --file "missing.mp3"
step --dry-run search web "StepFun"
```

- 退出码：`0` 成功；`1` 内部错误；`2` 参数/通道错误；`3` 缺少凭据；`4` API/业务失败；`5` 网络或等待超时。
- JSON 错误写 stderr：

```json
{"error":{"kind":"api","message":"...","type":"rate_limited","status":429,"retryable":true}}
```

## 开发与验证

```powershell
npm test
npm run typecheck
npm run lint
npm run build
```

测试使用 mock fetch 和临时配置目录，不消耗真实额度。线上实测过的接口与已知限制见 [docs/api-matrix.md](docs/api-matrix.md) 和 [docs/verification.md](docs/verification.md)。

发布新版本：修改 `package.json` 的 `version`，提交后打同名 tag（如 `v0.2.0`）并推送，GitHub Actions 会自动构建并创建 Release。

更多接口路径和官方文档来源见 [docs/api-matrix.md](docs/api-matrix.md)。
