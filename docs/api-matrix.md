# StepFun API 通道与端点

所有请求使用 `Authorization: Bearer <API_KEY>`。本项目采用 **Plan 优先、必要接口按量回退**，不会在失败的生成请求后自动换通道重试。

| CLI | 方法 | 相对 API Root 的路径 | 实际路由 | 官方文档 |
|---|---|---|---|---|
| `audio tts` | POST | `/audio/speech` | 当前 Profile；Plan 默认 `stepaudio-2.5-tts` | [语音合成](https://platform.stepfun.com/docs/zh/api-reference/audio/create-audio) |
| `audio generate` | POST | `/audio/generate` | 按量；Plan Profile 自动回退 | [音频生成](https://platform.stepfun.com/docs/zh/api-reference/audio/generate) |
| `audio music submit` | POST | `/audio/music/submit` | 按量；Plan Profile 自动回退 | [音乐生成](https://platform.stepfun.com/docs/zh/api-reference/audio/music) |
| `audio music query` | POST | `/audio/music/query` | 按量；Plan Profile 自动回退 | 同上 |
| `audio voice clone`（上传） | POST multipart | `/files` | 按量；Plan Profile 自动回退 | [上传文件](https://platform.stepfun.com/docs/zh/api-reference/files/create) |
| `audio voice clone`（创建） | POST | `/audio/voices` | 当前 Profile；Plan 优先 | [音色复刻](https://platform.stepfun.com/docs/zh/api-reference/audio/create-voice) |
| `audio voice list` | GET | `/audio/voices?limit=…&order=…` | 当前 Profile | [音色列表](https://platform.stepfun.com/docs/zh/api-reference/audio/list-voice) |
| `audio transcribe` | POST multipart | `/audio/transcriptions` | 按量；Plan Profile 自动回退 | [语音识别](https://platform.stepfun.com/docs/zh/api-reference/audio/transcriptions) |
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

- 国内 Plan 的 `stepaudio-3-tts` 实测返回 `model_invalid`；`stepaudio-2.5-tts` 成功生成 MP3，因此 Plan 默认使用后者。
- 国内 Plan 的 `/step_plan/v1/audio/transcriptions` 实测 404；同一 Key 的按量 `/v1/audio/transcriptions` 转写成功，因此 ASR 固定走按量回退。
- 国内 Plan 文搜图两次请求均返回 `code=0`，但结果数为 0；已验证端点可访问，未获得实际图片结果。
- 国内按量网页搜索 `n=1` 成功。
- 音频生成、音乐、音色复刻和国际节点未做真实生成验证。
- 不自动重试音乐、TTS、音频生成、音色创建，避免重复生成或重复计费。
- `usage` 的两个端点国内、国际都已实测可用（2026-12-06）。国际 `/v1/accounts` 返回 `balance`、`total_cash_balance`、`total_voucher_balance`、`type`，但没有币种字段；无套餐时 `/step_plan/v1/usage` 返回 `quota.allowed=false`、`reason=no_active_subscription`。
