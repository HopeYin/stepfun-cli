# StepFun API 通道与端点

所有请求使用 `Authorization: Bearer <API_KEY>`。本项目采用 **Plan 优先、必要接口按量回退**，不会在失败的生成请求后自动换通道重试。

| CLI | 方法 | 相对 API Root 的路径 | 实际路由 | 官方文档 |
|---|---|---|---|---|
| `audio tts` | POST | `/audio/speech` | 当前 Profile；`global-plan` 默认 `stepaudio-2.5-tts`，其他默认 `stepaudio-3-tts` | [语音合成](https://platform.stepfun.com/docs/zh/api-reference/audio/create-audio) |
| `audio generate` | POST | `/audio/generate` | `cn-plan` 走 Plan（`stepaudio-3-gen`）；`global-plan` 回退按量 | [音频生成](https://platform.stepfun.com/docs/zh/api-reference/audio/generate) |
| `audio music submit` | POST | `/audio/music/submit` | `cn-plan` 走 Plan（`stepaudio-3-music`）；`global-plan` 回退按量 | [音乐生成](https://platform.stepfun.com/docs/zh/api-reference/audio/music) |
| `audio music query` | POST | `/audio/music/query` | `cn-plan` 走 Plan；`global-plan` 回退按量 | 同上 |
| `audio voice clone`（上传） | POST multipart | `/files` | 按量；Plan Profile 自动回退 | [上传文件](https://platform.stepfun.com/docs/zh/api-reference/files/create) |
| `audio voice clone`（创建） | POST | `/audio/voices` | 当前 Profile；Plan 优先 | [音色复刻](https://platform.stepfun.com/docs/zh/api-reference/audio/create-voice) |
| `audio voice list` | GET | `/audio/voices?limit=…&order=…` | 当前 Profile | [音色列表](https://platform.stepfun.com/docs/zh/api-reference/audio/list-voice) |
| `audio transcribe` | POST multipart | `/audio/transcriptions` | `cn-plan` 走 Plan（`stepaudio-3-asr-max`）；`global-plan` 回退按量 | [语音识别](https://platform.stepfun.com/docs/zh/api-reference/audio/transcriptions) |
| `search web` | POST | `/search` | 按量；Plan Profile 自动回退 | [网页搜索](https://platform.stepfun.com/docs/zh/api-reference/search/search) |
| `search image` | POST | `/search-image` | 仅 Step Plan | [文搜图](https://platform.stepfun.com/docs/zh/api-reference/search/search-image) |
| `usage`（套餐） | GET | Host + `/step_plan/v1/usage` | 固定 Plan 路径，与 Profile 通道无关 | 未见公开文档 |
| `usage`（余额） | GET | Host + `/v1/accounts` | 固定按量路径，与 Profile 通道无关 | 未见公开文档 |

## Host 与 API Root

- 国内标准：`https://api.stepfun.com/v1`
- 国际标准：`https://api.stepfun.ai/v1`
- 国内 Step Plan：`https://api.stepfun.com/step_plan/v1`
- 国际 Step Plan：`https://api.stepfun.ai/step_plan/v1`

`--base-url` 是完整 API Root 覆盖。自定义地址若不以 `/step_plan/v1` 结尾，CLI 不会猜测其按量回退地址，而会要求显式配置。

## 实测与兼容性

- 国内 Step Plan 自 2026-12-28 起[支持 StepAudio 3 系列](https://platform.stepfun.com/docs/zh/announcements/step-plan-stepaudio-3)。当天已在 Plan 和按量两个通道真实调用全部 7 个 StepAudio 3 模型，均成功，明细见 [verification.md](verification.md)。
- Plan 不提供 `step-tts-2`、`step-tts-mini`（`model_invalid`）；按量可用。
- 语音合成和音频生成只要请求里带 `stream_format`（包括 `audio`），就无法输出 wav（HTTP 400 `wav format is not supported for stream mode`），因此 CLI 只在 SSE 模式下发送该字段。
- TTS 的 SSE 事件名在 JSON 的 `type` 字段，没有 `event:` 行；`return_url` 不能与 `stream_format` 同时发送。
- `stepaudio-2.5-asr` 在 Plan 下只支持 SSE 接口，CLI 未实现该接口，因此指定它时回退按量。
- 国际站没有对应公告；用没有套餐的国际 Key 探测，Plan 路径的 `stepaudio-3-tts` 返回 `model_invalid`。因此 `global-plan` 保持原有路由。
- `stepaudio-3-gen-preview` 与 `stepaudio-3-music-preview` 于 2026-12-31 [失效](https://platform.stepfun.com/docs/zh/announcements/stepaudio-3-release)，默认模型已改为正式版 ID。
- 国内 Plan 文搜图返回 `code=0`、`block=false`，但结果数一直为 0，官方文档的“故宫”示例也一样；按量通道该端点返回 404。
- 语音识别接口按文件扩展名判断格式，只接受 flac、mp3、mp4、mpeg、mpga、m4a、ogg、wav、webm、aac、opus，拒绝裸 pcm。
- 读取响应体同样受 `--timeout` 限制；超时现在报网络错误（退出码 5），不再报内部错误。
- `step-audio-2-think` 出现在 `/models` 里，但按量调用返回 404 `model_invalid`。
- 国内按量网页搜索 `n=1` 成功。
- 音色复刻已在 `cn-plan` 真实创建一次（按量上传、Plan 创建，费用从套餐扣）；国际节点未做真实生成验证。
- 不自动重试音乐、TTS、音频生成、音色创建，避免重复生成或重复计费。
- `usage` 的两个端点国内、国际都已实测可用（2026-12-06）。国际 `/v1/accounts` 返回 `balance`、`total_cash_balance`、`total_voucher_balance`、`type`，但没有币种字段；无套餐时 `/step_plan/v1/usage` 返回 `quota.allowed=false`、`reason=no_active_subscription`。
