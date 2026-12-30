# AGENTS.md

## Project
- NestJS 12 ESM app (`"type": "module"`) for outbound PBX calls (Asterisk AMI + SSH audio upload).
- Entrypoints: `src/main.ts` (global `ValidationPipe({ whitelist: true, transform: true })`, listens on `PORT`, default 3000) -> `src/app.module.ts` imports `ConfigModule.forRoot({ isGlobal: true })`, `PbxModule`, `CallModule`.
- `CallModule` (`src/call/*`): `POST/GET /calls` API (protected by `ApiKeyGuard`); stores call state in-memory only (lost on restart). `CreateCallDto` uses `class-validator`/`class-transformer`.
- `PbxModule` (`src/  pbx/*`): `AmiService` maintains a raw TCP AMI connection (login on connect, auto-reconnect 5s, emits AMI events) and `AudioService` converts audio via `ffmpeg` then uploads to PBX over SSH (`ssh2` exec/cat, no SFTP).
- `ApiKeyGuard` (`src/  common/api-key.guard.ts`) requires `x-api-key` matching `APP_API_KEY` (timing-safe compare); missing key => 500.

## Commands
- Install: `npm install`
- Dev/build: `npm run start:dev` (watch) | `npm run start` | `npm run build` | `npm run start:prod` (`node dist/main`)
- Lint/format: `npm run lint` (`oxlint --type-aware src/ test/`) | `npm run format` (Prettier `src/**/*.ts test/**/*.ts`)
- Tests (Vitest): `npm test` (all `*.spec.ts`) | `npm run test:e2e` (`test/*.e2e-spec.ts`, config `vitest.config.e2e.ts`)
- Single test: `npx vitest run src/app.controller.spec.ts` (or any `*.spec.ts` path/pattern). Watch one: `npx vitest src/call/call.service.spec.ts`

## Repo-specific quirks
- Directory names are literal and include two spaces: `src/  pbx/` and `src/  common/` (note imports like `./  pbx/pbx.module.js`). Preserve these paths/imports when editing or adding files.
- ESM/TS: relative imports must end in `.js`; `moduleResolution` is `nodenext`; `__dirname` is unavailable (use `import.meta.dirname`). Vitest globals are enabled (`vi`, not `jest`).
- Config: `ConfigModule` loads `.env` from the process CWD. `src/.env` exists as an example/template with the required keys (PBX/AMI/SSH/call settings) but is not the default load path—copy to `./.env` for local runs.
- `AmiService.onModuleInit()` connects immediately and `config.getOrThrow`s `PBX_HOST`/`PBX_AMI_USER`/`PBX_AMI_SECRET`; boot fails without these env vars. The e2e test boots the full `AppModule` (`test/app.e2e-spec.ts`), so it will attempt a real AMI connection—prefer focused unit specs for behavior changes.
- Runtime deps/tools not in npm: `ffmpeg` must be on `PATH` (or `FFMPEG_PATH`) for audio conversion; PBX must accept SSH from this app.
- No CI workflows and no repo-local OpenCode config were found. `dist/` and `src/.env` may be present locally; `dist`/`.env` are gitignored.
