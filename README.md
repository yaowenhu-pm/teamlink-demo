# TeamLink · 共创风景

和朋友一起改一幅风景。可以拖动太阳、画一条落叶路线，也可以说一句“增加两艘船，下点小雨”。

[打开共享风景](https://teamlink.yaowenhu.cn/) · [只在本机试手势](https://teamlink.yaowenhu.cn/gesture/) · [备用入口](https://teamlink-yaowenhu.pages.dev/)

## 两个人试一次

1. 打开共享风景，拖动太阳后松手。也可以点击“画落叶路线”，画一笔再松手。
2. 请同伴用手机扫描画布旁的二维码。房间链接有效 **6 小时**，持有链接的人可以查看并修改风景，只分享给参与者。
3. 在一端输入“增加两艘船，下点小雨”，另一端观察船和雨的变化。试试撤销，确认画面在两端更新。

若页面提示“本机预览”，先等房间连接成功。链接过期后重新建房并分享新码。对话调景不可用时仍可直接拖动对象。

| 在哪里操作 | 可以试什么 | 谁能看到 |
|---|---|---|
| 首页共享房间 | 鼠标、手势、调景指令、撤销与重做 | 同一房间的参与者，通常约 1–2 秒同步 |
| 独立手势实验 | 移动单朵花、单片云，试验图层和外观复制 | 仅当前设备，不写入首页房间 |

相机画面在设备上处理。首次使用需下载约 10 MB 识别文件，授予相机权限后再试捏合。按 `?` 查看主画布快捷键，或阅读[手势操作](docs/GESTURES.md)和[三分钟演示](docs/DEMO-3MIN-ZH.md)。

## 本地运行

需要 Node.js 24 和 npm，在项目目录执行：

```sh
npm ci
npm run build

PUBLIC_ORIGIN=http://127.0.0.1:4328 \
DATABASE_PATH=/tmp/teamlink-local.sqlite \
ROOM_IP_SALT=local-demo-only-change-for-deploy \
PORT=4328 npm run preview
```

打开 <http://127.0.0.1:4328>。以上配置仅供本地开发；运行测试使用 `npm test`。

本地默认使用基础调景指令和 SQLite。线上由 Cloudflare Pages 提供网站，Pages Functions 处理共享房间，D1 保存房间状态，Workers AI 解析对话。GitHub 保存源代码，GitHub Pages 入口继续跳转到主站。发布步骤见[免费部署说明](deploy/CLOUDFLARE.md)。

## 共享范围与额度

- 发送对话时，Cloudflare Workers AI 会收到本次消息和当前风景的数值参数。模型不会收到房间链接、历史对话、对象坐标或摄像头画面。请只使用适合共享的演示内容。
- 全站每天最多受理 200 次 AI 请求，实际可用量还受 Cloudflare 免费额度影响。AI 不可用时可以继续直接调景。房间同步另受动态请求和数据库额度约束。
- 对话用于调整已有的风景元素。本项目使用独立演示数据，未接入真实团队资料。

更多细节：[验证记录](docs/VERIFICATION.md) · [识别依赖与许可](web/vendor/hand-vision/manifest.json)

灵感来自 Bret Victor 的 [Inventing on Principle](https://worrydream.com/InventingOnPrinciple/)：让创作者与正在创造的东西建立即时联系。

## 版本记录

旧的[导出画布设计](docs/PRINCIPLE_AND_SCOPE.md)和[副本交接手册](docs/EXPERIENCE.md)记录本地原型。现版的共享房间与历史副本分开使用。
