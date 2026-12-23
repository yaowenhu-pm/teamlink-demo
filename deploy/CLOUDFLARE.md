# 免费部署

[正式站](https://teamlink.yaowenhu.cn/) 与 [Pages 入口](https://teamlink-yaowenhu.pages.dev/) 使用同一个 Pages 项目。项目采用 Direct Upload。GitHub 保存源码，推送仓库不会自动更新线上版本。

## 运行方式

- Pages 托管静态资源。只有 `/api/*` 和构建时列出的影音路径进入 Pages Functions。浏览器请求音视频片段时，Worker 会处理单段 Range，便于手机播放与跳转。
- Pages 构建保留手势模型和 Wasm 原件，并为支持解压流的浏览器生成独立压缩的 256 KiB 分片。浏览器按需并发下载、按顺序解压拼接，单片失败时最多重试两次。拼接后的文件由原识别加载器核对长度和 SHA-256，再写入本机缓存。
- D1 绑定名为 `DB`，空库通过 `drizzle/` 中的迁移初始化。房间链接有效 6 小时。过期即拒绝访问，旧行在后续建房时分批清理。
- `AI` 绑定调用 `@cf/openai/gpt-oss-20b`。每次只发送本条指令和可修改的数值参数。服务端验证模型结果，再按房间版本保存。失败时沿用原场景，保留手动编辑，不转发至其他模型服务。
- `ROOM_IP_SALT` 是 Pages 的服务端密钥，用于限制短时间内重复建房。请勿将密钥、房间凭证或账号配置放入仓库、构建目录的 public 子目录或部署日志。

## 本地验证

使用 Node.js 24 和仓库锁定的 Wrangler 版本。以下命令只构建本地版，测试使用独立数据和模拟的模型接口。

```sh
npm ci
npm test
npm run build:cloudflare
```

没有设置 `TEAMLINK_D1_ID` 时会生成 `build/pages-local/`，只使用本地指令解析，未绑定云端 AI。常规本地运行可按[首页说明](../README.md)启动 Node 和 SQLite。

## 生产发布

线上已经有名为 `teamlink-yaowenhu` 的 Pages 项目和名为 `teamlink-rooms` 的 D1 数据库。更新时沿用现有资源与密钥。先确认 Wrangler 登录的账号、Workers Free 计划和目标数据库，再在项目根目录执行。

```sh
set -e
W="$PWD/node_modules/.bin/wrangler"
export TEAMLINK_D1_ID
TEAMLINK_D1_ID=$("$W" d1 list --json | node --input-type=module -e "
  import { readFileSync } from 'node:fs'
  const matches = JSON.parse(readFileSync(0, 'utf8')).filter(db => db.name === 'teamlink-rooms')
  if (matches.length !== 1 || !matches[0].uuid) process.exit(1)
  process.stdout.write(matches[0].uuid)
")
test -n "$TEAMLINK_D1_ID"
npm run build:cloudflare
cd build/cloudflare
"$W" d1 migrations list DB --remote
```

核对待执行迁移的内容。仅在有新迁移且已确认兼容性时执行 `"$W" d1 migrations apply DB --remote`。继续在同一个终端和目录发布。

```sh
"$W" pages deploy public --project-name teamlink-yaowenhu --branch main
curl -fsS https://teamlink-yaowenhu.pages.dev/api/ready
curl -fsS https://teamlink.yaowenhu.cn/api/ready
```

`/api/ready` 应返回 `ok=true`、`mode=ai` 和 `provider=workers-ai`。这项检查覆盖数据库表、触发器和绑定配置。用一个新房间做真实验收，扫描二维码加入第二端，发送“鸟改成五只”，核对两个页面上的鸟，再检查手动编辑、撤销和刷新。真实指令会消耗免费额度。

## 首次建站与回退

首次建立独立环境时，先创建 Pages 项目与 D1 数据库，按环境调整脚本里的资源名，随后用安全随机数设置新的生产密钥。已有站点发布时跳过这一步。

```sh
"$W" pages project create teamlink-yaowenhu --production-branch main --compatibility-date 2026-04-01
"$W" d1 create teamlink-rooms --location apac --update-config=false
openssl rand -hex 32 | tr -d '\n' | "$W" pages secret put ROOM_IP_SALT --project-name teamlink-yaowenhu
```

[自定义域名](https://developers.cloudflare.com/pages/configuration/custom-domains/)只需在 Pages 绑定子域名，然后在当前 DNS 服务商处把 `teamlink` 指向 `teamlink-yaowenhu.pages.dev`，记录类型为 CNAME。等到 Pages 显示 Active 和 SSL enabled 后验证 HTTPS。保留根域和其他子域的解析。

如发布有问题，可在 Pages 的 Deployments 中将生产流量切回上一个已验证版本。此操作只回退代码，D1 数据保持原状。数据库变更应单独评估兼容性。

## 免费额度

维持 Workers Free，避免启用付费服务。全站按 UTC 自然日最多受理 200 次 AI 请求，模型的可用次数也取决于账户剩余免费额度。打开的房间通过轮询同步，页面隐藏时暂停轮询。若动态请求或数据库额度耗尽，共享功能会受影响。当前额度以 [Pages Functions](https://developers.cloudflare.com/pages/functions/pricing/)、[D1](https://developers.cloudflare.com/d1/platform/pricing/) 和 [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) 官网为准。
