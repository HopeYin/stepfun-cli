# StepFun CLI (Unofficial)

Agent-first Node.js CLI for StepFun Audio, Search and usage APIs. It is built on the official StepFun APIs and does not modify other AI agents' configuration files.

## Requirements and build

- Node.js 20+
- Default output: one JSON document on stdout; diagnostics on stderr
- Binaries: `step` and `stepfun`
- Works on Windows, macOS and Linux (CI runs all three on Node 20 and 22)

```bash
npm install -g https://github.com/HopeYin/stepfun-cli/releases/latest/download/stepfun-cli.tgz
step --version
```

If smallstep's `step` certificate tool is installed, use the `stepfun` alias instead. Do not install with `npm install -g github:HopeYin/stepfun-cli`: npm 11+ skips build scripts for global installs, so the command would be missing its build. The release tarball is prebuilt.

From source: `git clone`, then `npm install` (builds `dist/`) and `npm link`.

Agent skill: copy [skills/stepfun-cli](skills/stepfun-cli) into `~/.claude/skills/` (Claude Code) or your agent's skills folder.

## Four API-key profiles

| Profile | API root |
|---|---|
| `cn-plan` | `https://api.stepfun.com/step_plan/v1` |
| `global-plan` | `https://api.stepfun.ai/step_plan/v1` |
| `cn-paygo` | `https://api.stepfun.com/v1` |
| `global-paygo` | `https://api.stepfun.ai/v1` |

```powershell
step auth login --profile cn-plan --api-key "your-key"
step auth login --profile cn-paygo --api-key "your-key"
step auth use cn-plan
step auth status
```

Login and status are local-only operations; neither verifies the key online. The first saved profile becomes the default; later logins only save the key and keep the current default, so the billing channel never changes silently. Add `--use` to switch on login. Use `STEPFUN_CONFIG_DIR` to isolate configuration and `STEPFUN_API_KEY` for environment-based authentication.

## Plan-first routing

- `cn-plan` / `global-plan`: dual-channel capabilities use Plan. Paygo-only APIs use the same region's paygo root and mark fallback results with `channel: "paygo"` and `fallbackFrom: "plan"`.
- `cn-paygo` / `global-paygo`: explicitly force paygo; they never switch to Plan automatically.
- No failed generation request is retried on another channel, preventing duplicate charges.
- `cn-plan` runs StepAudio 3 TTS, audio generation, music and ASR (`stepaudio-3-asr-max`) through Plan, as [announced on 2026-12-28](https://platform.stepfun.com/docs/zh/announcements/step-plan-stepaudio-3). Choosing another model for generation, music or ASR falls back to paygo.
- `global-plan` has no matching announcement: TTS defaults to `stepaudio-2.5-tts`, while audio generation, music and ASR fall back to paygo.
- If a music submission reports `fallbackFrom: "plan"`, query that task with the same region's paygo profile.
- Plan voice cloning uploads through paygo `/files`, then creates the voice through Plan `/audio/voices`.
- Image search remains Plan-only.

## Commands

```powershell
step audio tts --text "Hello" --voice "cixingnansheng" --out "speech.mp3"
step audio generate --text "Hello" --instruction "Rain in the distance" --out "scene.mp3"
step audio music submit --caption "Warm R&B" --response-format mp3 --wait --out "music.mp3"
step audio music query --task-id "task-id" --wait --out "music.mp3"
step audio voice clone --file "voice.mp3" --text "Source transcript"
step audio voice list --limit 50
step audio transcribe --file "meeting.mp3" --hotwords '["StepFun"]'   # mp3, wav, ogg, opus, flac, m4a, aac, webm; not raw pcm
step search web "StepFun API" --n 5 --category programming
step --profile cn-plan search image "The Forbidden City" --topk 5
step usage --only plan
```

- TTS supports binary output, download URLs and SSE with subtitles. Audio generation saves the returned audio directly; its SSE and download-URL modes are not exposed yet. `--speaker` requires `--roles-file`.
- Existing output files are rejected before generation unless `--force` is supplied.
- `step usage` reads Step Plan credits (`/step_plan/v1/usage`) and the pay-as-you-go balance (`/v1/accounts`) with one key; the two are independent and never summed. If one side fails the other is kept and `complete` is `false`. Global profiles use the same paths on `api.stepfun.ai` (verified); the global API reports no currency, so `currency` is `null`.
- Use `--dry-run` to inspect routing and requests without reading files or making network calls.

## Errors and verification

Exit codes: `0` success, `1` internal, `2` usage/channel, `3` credentials, `4` API/business failure, `5` network/wait timeout. JSON errors are written to stderr.

```powershell
npm test
npm run typecheck
npm run lint
npm run build
```

The automated suite uses mocked HTTP responses. On 2026-12-28 every StepAudio 3 model was called live on both China channels, covering TTS, audio generation, music, ASR and web search through the CLI. Cloned voices were created on both `cn-plan` (`stepaudio-3-tts`) and `cn-paygo` (`step-tts-2`). The international endpoints have not been exercised with paid live requests. See the [Chinese guide](README.md), [API matrix](docs/api-matrix.md), and [verification record](docs/verification.md).
