# Helm 官方数据授权服务

这份说明面向持有获批开放平台应用的服务运营方。普通用户只需安装 Helm，在「社媒运营 → 数据中心 → 同步设置」输入运营方提供的 HTTPS 地址。知识库报表绑定、导入与补录独立运行，无需安装本服务。

## 平台配置

| 变量 | 用途 |
| --- | --- |
| `HELM_SOCIAL_ORIGIN` | 独立的 HTTPS 来源，例如 `https://social.example.org`，不带结尾斜线、查询参数或子路径 |
| `HELM_SOCIAL_DIR` | 知识库、代码仓库和网站根目录之外的独立绝对路径，用于加密保存连接。Unix 下由运行用户拥有，仅该用户可访问，推荐权限 0700 |
| `HELM_SOCIAL_KEY` | 由安全随机数生成器生成的 32 字节独立密钥，编码为 64 位十六进制字符串。由服务管理器或密钥管理器注入，单独备份 |
| `HELM_SOCIAL_PORT` | 可选，本机回环监听端口，默认 43126 |
| `HELM_DOUYIN_CLIENT_KEY`、`HELM_DOUYIN_CLIENT_SECRET` | 抖音审核通过的网站应用凭据 |
| `HELM_BILI_CLIENT_ID`、`HELM_BILI_CLIENT_SECRET` | B 站审核通过的应用凭据 |
| `HELM_BILI_ARCHIVES` | 仅设为 `1` 才启用 B 站公开视频。变更此设置后，已有连接需要断开重连 |

至少配置一个平台的完整凭据。只有服务端接收这些变量，不要写入 Obsidian、构建产物、代码或分发包。

### 抖音

在平台登记精确回调地址 `https://social.example.org/oauth/callback/douyin`，将示例域名换成实际服务域名。申请 `user_info`、`fans.data.bind` 权限，使用[网站授权码](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/account-permission/douyin-get-permission-code)和[令牌交换](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/account-permission/get-access-token)。服务核对[公开信息](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/account-permission/get-account-open-info/)，从[粉丝数据](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/account-management/fans-portrait-data/get-user-fans-data)中仅取粉丝总数。粉丝数须超过 100，首次授权可能需等待两天。服务按需[刷新访问令牌](https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/account-permission/refresh-access-token)，刷新凭据失效后需用户重新授权。

### B 站

登记 `https://social.example.org/oauth/callback/bilibili`，将示例域名换成实际服务域名。申请 `USER_INFO` 和 `USER_DATA`。如需最近 10 条公开视频的统计，另申请 `ARC_BASE` 与 `ARC_DATA`，再开启稿件选项。请核对[授权与刷新](https://open.bilibili.com/doc/4/eaf0e2b5-bde9-b9a0-9be1-019bb455701c)、[签名标准](https://open.bilibili.com/doc/4/8673959e-f7bb-56e6-6e68-d225f971b81b)、[已授权权限](https://open.bilibili.com/doc/4/08f935c5-29f1-e646-85a3-0b11c2830558)、[账号数据](https://open.bilibili.com/doc/4/90936ab5-7c06-e24f-2ad0-0fd6e10c7386)、[稿件列表](https://open.bilibili.com/doc/4/a24030b7-6b8f-b36c-32d8-a4aae67fcc35)和[稿件数据](https://open.bilibili.com/doc/4/3f46ac2e-1318-3aa0-5548-0d9fd624d520)。只有本人已公开稿件会进入统计，未登记作品等待用户核对。后台长时间未运行导致令牌过期时，需重新授权。

## 启动与验证

1. 使用支持原生 fetch 的 Node.js 18 或更高版本。将三个 JavaScript 文件放在同一目录，配置环境变量后运行 `node server.js`。本服务仅依赖 Node.js 内置模块。
2. 使用一个进程运行。服务监听 `127.0.0.1`，前置可信反向代理负责 HTTPS。仅转发下表列出的路径，保留回调查询参数及请求的 Authorization 头。关闭请求体、授权头和回调查询参数日志，禁用缓存与重定向，按部署场景限制访问和请求速率。不要直接把会话目录对外提供下载。
3. 通过桌面版 Helm 的「连接官方数据」填写实际服务域名，核实授权页面的应用和权限。5 分钟内回到 Helm 点「已授权，核对账号」，核对平台昵称和授权标识末尾，确认连接。先用获准的测试账号核对总数和时间，再开放给其他用户。
4. 在数据中心检查同步结果、重复更新和手填值保留。断开后再次获取应失败。断开会删除服务端该连接记录和本机连接，不会代用户撤销平台应用授权。服务不可达时，用户可先在平台撤权，再单独移除本机连接。

| 方法和路径 | 行为 |
| --- | --- |
| POST `/v1/start` | 接收平台和本次配对验证码的摘要，返回授权 URL 与一次性 state |
| GET `/oauth/callback/douyin`、`/oauth/callback/bilibili` | 校验 state，交换令牌并核对账号 |
| POST `/v1/claim` | 核对配对验证码并领取独立连接凭据 |
| POST `/v1/metrics` | 核对连接身份并返回允许的指标 |
| POST `/v1/disconnect` | 删除服务端该连接 |

POST 使用 JSON。后两项使用同一服务签发的 Bearer 凭据。平台令牌只保存在服务端。插件使用 [Obsidian 密钥存储](https://docs.obsidian.md/plugins/guides/secret-storage)保管服务连接凭据，请只启用可信插件。服务地址、密钥引用和检查时间按设备保存。服务端持久化文件使用 AES-256-GCM 加密。更换密钥或域名后，旧记录无法由新配置直接读取。运营方应按获批用途设定留存期限、清理废弃连接并告知用户数据处理范围。
