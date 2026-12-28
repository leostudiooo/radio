# BA4VUN QSO Log

个人业余电台 QSO 日志单页应用。呼号 BA4VUN,常驻南京。

## 技术栈

- **前端**: SvelteKit 5(SPA,SSR 关闭)+ Svelte 5 runes + Tailwind 4
- **后端**: Supabase(PostgreSQL 17 + Auth + Passkey)
- **部署**: Cloudflare Pages + Pages Functions
- **终端**: 主页使用 vendored wterm(submodule)

## 主要功能

- QSO 日志增删改查,支持呼号、频段、模式、日期筛选
- 设备管理(收发信机、天线、调谐器等),可激活/停用
- QSL 卡片管理
- ADIF 格式导入/导出
- Passkey 与 Magic Link 登录(管理员可写,公开只读)
- 主页终端界面,支持 `ls` / `cd` / `cat` / `auth` / `qso` / `equipment` 等命令
- QRZ.com 呼号查询(经 Cloudflare Function 代理)

## 本地开发

需要 Node.js、pnpm、Supabase CLI。克隆时记得带 submodule:

```bash
git clone --recursive <repo-url>
cd radio
pnpm install
pnpm gen-types    # 需要先 supabase link
pnpm dev
```

常用命令:`pnpm build` / `pnpm test` / `pnpm check` / `pnpm lint` / `pnpm format`。
本地 Supabase:`supabase start` → `supabase db push`。

## 环境变量

参考 `.env.example`。Supabase、QRZ、Cloudflare 相关变量都在里面。
`QRZ_USERNAME` / `QRZ_PASSWORD` 应配置在 Cloudflare Pages 后台,不要写进 `.env`。

## 项目结构

- `src/lib/logic/` — 纯 TS 业务逻辑(ESLint 禁止 import Svelte/UI/浏览器全局)
- `src/lib/ui/` — Svelte 5 组件 + runes stores
- `src/lib/i18n/` — typesafe-i18n(en/zh)
- `src/routes/` — SvelteKit 路由(SPA 模式,用 `onMount` 加载数据)
- `functions/` — Cloudflare Pages Functions(呼号查询 API)
- `supabase/` — 数据库迁移 + 本地配置
- `vendors/wterm/` — wterm 终端组件源码(submodule)

详细架构约束、设计系统规则、命名约定见 `AGENTS.md`。

QSL 验证码的权限模型、Supabase Advisor 告警解释和泄露处置流程见
[`docs/dev-notes/qsl-verification-security.md`](docs/dev-notes/qsl-verification-security.md)。

## 部署

`pnpm build` 后部署到 Cloudflare Pages,Functions 随仓库自动走。

## 构建和验证

提交前运行 `pnpm check`、`pnpm lint`、`pnpm test` 和 `pnpm build`。GitHub Actions 使用占位配置检查构建，不连接生产数据库。Cloudflare Pages 需要检出 wterm 子模块，构建目录 `build/` 不纳入版本控制。

### 同源字体

浏览器从本站的 `/fonts/` 加载字体。构建脚本根据中文字符集和字体版本选择子集，优先使用已有文件。没有匹配的子集和字体源时，使用仓库内的备用子集并给出提示，新增字符由系统字体补齐。

更新中文文案后，可以通过环境变量指定包含 SourceHanSansCN-Regular.otf、SourceHanSansCN-Medium.otf 和 SourceHanSansCN-Bold.otf 的 2.004 字体目录，运行 `FONT_SOURCE_DIR=/path/to/CN pnpm build`。提交新生成的子集及 `src/lib/generated/fonts.css`，并同步更新脚本的备用版本。已配置 Wrangler 的构建环境也可设置 `FONT_REFRESH_R2=1` 复用 R2 缓存。兼容旧的 `PUBLIC_CJK_FONT_ASSET_ORIGIN` 开关。

### 数据库验证

在本地 Supabase 上应用迁移后，使用 psql 开启 `ON_ERROR_STOP` 执行 `supabase/tests/station_writes_test.sql`，检查角色和所有权、时间顺序、QSL 状态映射及公开确认权限。部署应用不会自动应用数据库迁移。
