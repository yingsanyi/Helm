# Helm

<p align="center">
  <img src="docs/assets/helm-banner.png" alt="Helm 舵轮 · 在 0 与 1 之间，留一扇向阳的窗" width="100%" />
</p>

<p align="center">
  <strong>Helm 舵轮 · 在 0 与 1 之间，留一扇向阳的窗。</strong><br />
  面向本地知识库的 Obsidian 日光工作台 —— 把科研阅读、日常节律、灵感画布、社媒运营与隐私加密收拢到同一片有温度的视野里。<br />
  <em>A local-first, sunlit Obsidian workspace uniting hanging task cards, research pipelines, semantic canvases, social workflows, and AES-256-GCM encryption.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.9-2e5d4b?style=flat-square" alt="Version 0.1.9" />
  <img src="https://img.shields.io/badge/Obsidian-Desktop%20%26%20Mobile%201.13.0%2B-4a3f8f?style=flat-square" alt="Obsidian Desktop & Mobile 1.13.0+" />
  <img src="https://img.shields.io/badge/Local--First-Markdown%20%26%20AES--256--GCM-945428?style=flat-square" alt="Local-First & AES-256-GCM" />
  <img src="https://img.shields.io/badge/AI-OpenAI%20%7C%20Anthropic%20%7C%20Gemini-3b6978?style=flat-square" alt="Multi-Provider AI" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-52796f?style=flat-square" alt="MIT License" /></a>
</p>

<p align="center">
  <a href="#为什么选择-helm">核心优势</a> ·
  <a href="#真实页面预览巡礼">真实页面预览</a> ·
  <a href="#3-认识品牌伙伴舵豆-helmie">认识舵豆 Helmie</a> ·
  <a href="#三层本地隐私与加密守护">隐私与加密</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#详细使用文档">详细文档</a> ·
  <a href="#english-overview-and-disclosures">English Overview</a>
</p>

---

<p align="center">
  <img src="docs/assets/preview-home.jpg" alt="Helm 阳光挂绳工作台首页真实运行画面" width="100%" />
  <br />
  <sub>真实运行于 Obsidian 桌面端的 Helm「阳光挂绳工作台」（暖棉白主题 · 隔离演示 Vault 合成数据）</sub>
</p>

**Helm 舵轮** 不只是一张仪表盘皮肤，而是一套围绕 **本地 Markdown 笔记库** 生长的完整个人工作系统。它把每天最常往返的「待办专注、科研管线、文献阅读、趋势追踪、灵感画布、多平台创作运营与私密手记」放进同一扇向阳的窗里——你无需在七八个软件间反复切换，也无需把知识交出给任何云端平台。

---

## 为什么选择 Helm？

大多数 Obsidian 工作台方案要么停留在纯手工拼装的零散插件，要么牺牲本地隐私去换取云端协作体验。Helm 希望同时给你 **看得见的秩序与温度、打通全链路的工作流，以及默认收紧的数据主权**：

| 核心维度 | 传统拼装 / 云端工作台 | **Helm 舵轮** |
| --- | --- | --- |
| **每日启动体验** | 打开即面对冰冷的文件树或复杂 Dataview 代码 | **阳光挂绳工作台**：12 张模块化挂卡自由编排，一屏看清焦点、项目、文献、灵感与日程 |
| **工作流闭环** | 读论文、记灵感、画白板、做自媒体分散在不同应用 | **全链路合一**：趋势日报 & 文档预览 → 速记卡 & 语义画布 → 多平台社媒运营与复盘 |
| **Vault 侵入度** | 常要求固定文件夹命名或迁入专有数据库 | **零侵入目录绑定**：顺着你现有的文件夹结构接入，多 Vault 独立配置，换绑不搬迁旧文件 |
| **AI 隐私边界** | 上下文边界模糊，容易误传私密日记或未公开草稿 | **Fail-Closed 隐私防火墙**：自动剔除加密容器、密文块、私密目录与 `helm_ai: false` 笔记 |
| **本地加密深度** | 仅有简单隐藏或依赖外部压缩包加密 | **三层本地守护**：私密访问锁 + 块/文件加密 + 整目录单容器 `.helm-workspace`（AES-256-GCM） |
| **审美与情感留白** | 工具感过重，缺少陪伴感与生活气息 | **真实品牌 IP 体验**：4 套手工配色联动 Markdown 美化、品牌伙伴「舵豆 Helmie」与「拾光」拍立得照片墙 |

---

## 真实页面预览巡礼

> 以下所有截图均采集自 Obsidian 桌面端中实际运行的 Helm 插件（独立演示 Vault + 100% 合成演示数据，不包含真实个人笔记或已登录账号）。

### 1. 阳光挂绳工作台：12 张挂卡自由上墙，一屏掌控全局

首页默认挂起 6 张纸卡，会根据 Obsidian 窗格宽高自动换列、等比缩放，全部挂卡与标语始终稳稳落在一屏之内；空间较小时可点击挂卡右上角单独放大，按 `Esc` 一键返回。也可以随时通过命令「切换阳光挂墙与经典首页」切回经典布局，不移动任何笔记。

<p align="center">
  <img src="docs/assets/preview-suite-more.jpg" alt="Helm 资讯追踪、活动曲线、月历与加密理财挂卡真实运行画面" width="100%" />
  <br />
  <sub>自定义挂卡组合示例：趋势日报（GitHub + AI 中文导读）、低空前沿（政策 + 技术）、笔记活动曲线、继续编辑、月历与加密理财微瞰；月历上墙后右侧自动切换为模块山水分布预览</sub>
</p>

在左下角 **「设置 → 编辑挂卡布局」** 中，你可以从 4 大分类、12 张挂卡里自由挑选最多 6 张上墙，支持拖拽排序与 `小 / 中 / 大`（宽屏可占两列）三种尺寸：

| 分类 | 可选挂卡 | 解决什么问题 |
| --- | --- | --- |
| **日程与笔记** | 今日焦点 · 月历 · 灵感拾光 · 继续编辑 · 社媒运营 | 置顶跨天焦点 + 25 分钟番茄专注 + 等待反馈跟进；按真实访问顺序续写；月历联动排期与社媒待发 |
| **科研与阅读** | 科研进度管线 · 在读文献架 | 关联现有 Markdown 笔记，5 阶段进度条 + 14 天逾期/跟进雷达；跟踪精读进度与本周阅读时长 |
| **资讯追踪** | 趋势日报 · 低空前沿 | 按白名单公开源自动归档 GitHub / AI 行业大事件与论文 / 低空政策与无人机技术中文导读，本地 Markdown 持久留存 |
| **统计与理财** | 模块分布 · 笔记活动曲线 · 理财微瞰与决策 | 山水画直觉呈现各目录篇数；近 7 天 / 今日活跃热力曲线；独立密码加密的 `.helm-workspace` 投资决策手记 |

**顺手的小细节：**
- **顶部 `/` 快捷速记**：输入 `/t` 记待办、`/w` 登记等待反馈、`/s` 记灵感、`/i` 入收集箱、`/r` 建科研笔记、`/f` 解锁进入投资手记。
- **左书架 & 右时间线**：左侧书架与当前 Vault 文件夹逐级对应，支持一键展开专注浏览；右侧实时记录今日精力、文件动态与排期时间轴。
- **原地预览 Office 文档**：无需跳出 Obsidian，在模块页和收集箱即可内嵌只读预览 `.docx`、`.xlsx`、`.xls`、`.csv`、`.tsv`，原文件零改写。

---

### 2. 四套手工配色主题，工作台与 Markdown 美化一体联动

Helm 内置 **暖棉白、画廊白、复古斑驳、清晰绿** 四套原生视觉主题，搭配 4 种挂绳材质（棉绳 / 织带 / 滚珠链 / 皮绳）与可开关的日照光影、微风摆动（自动尊重系统的「减少动态效果」设置）。Markdown 美化随当前主题自动切换，可自由选择应用于「阅读视图 + 实时预览」、「仅阅读视图」或完全关闭。

<p align="center">
  <img src="docs/assets/preview-themes.jpg" alt="Helm 四套主题真实对比：暖棉白、画廊白、复古斑驳、清晰绿" width="100%" />
  <br />
  <sub>四套真实主题实景对比：挂墙光影、纸卡质感、木夹色调、山水配色与侧栏体系同步联动</sub>
</p>

---

### 3. 认识品牌伙伴「舵豆 Helmie」

**舵豆（Helmie）** 是 Helm 的品牌角色——一颗握着小舵轮、头顶嫩芽、随身带着速记纸片的土豆伙伴，代表 **「埋在本地踏实成长，稳住方向让灵感发芽」**。它会根据你的工作节奏在 **待机、思考、速记、灵感、守护、休眠** 六种状态间切换，既可以停靠在工作区右下角陪伴互动，也可以随时唤出 AI 伴侣浮窗。

<p align="center">
  <img src="docs/assets/helmie.png" alt="舵豆 Helmie 的六种工作状态：待机、思考、速记、灵感、守护、休眠" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/preview-helmie-chat.jpg" alt="舵豆 Helmie AI 伴侣浮窗真实运行画面" width="100%" />
  <br />
  <sub>点击右下角舵豆即可唤出可拖拽缩放的 AI 伴侣浮窗：一键总结当前笔记、提炼待办、发散灵感或将回复直接存入速记卡</sub>
</p>

- **开放的多模型接入**：原生支持 **OpenAI 兼容接口**、**Anthropic Messages** 与 **Gemini API（`generateContent`）**；配置地址与 Key 后动态拉取上游可用模型列表下拉选择，不绑定任何单一云厂商。
- **懂边界的本地助手**：自动结合当前打开的 Markdown 笔记对话，同时严格过滤私密目录、加密文件与局部密文块；对话历史保存在插件目录 `mascot-history.json`，不污染你的笔记库。

---

### 4. 社媒运营中心：把多平台创作与复盘接回本地知识库

对研究者、独立开发者和知识创作者而言，内容创作最痛的是「素材在笔记里，排期在表格里，数据在各平台后台里」。Helm 的 **社媒运营中心** 把 **小红书、抖音、B站** 的多品牌运营工作流直接接回 Obsidian：

<p align="center">
  <img src="docs/assets/preview-social.jpg" alt="Helm 社媒运营中心总览真实运行画面" width="100%" />
  <br />
  <sub>社媒运营总览：一站管理多品牌、多平台账号、今日发布队列、待确认选题与待补数据</sub>
</p>

- **从知识到成稿**：在「选题中心」直接引用本地笔记起草，在「创作工作台」打磨多平台适配版本，在「发布中心」与月历统筹排期（月历排期仅做工作安排，不会擅自自动发帖；投稿仍在平台官方页由本人确认完成）。
- **透明安全的数据回流**：支持在 Obsidian 内嵌官方创作后台按需识别当前可见指标卡/表格，也支持接入自托管 [Helm 授权服务](tools/social-gateway/README.md) 获取官方数据，或通过 CSV / TSV / XLSX / 粘贴快速批量导入与整批撤销。
- **按品牌周期复盘**：内置本地统计复盘，也可授权接入画布 AI 按日 / 周 / 月生成周期复盘与选题建议；目录级白名单控制 AI 取材范围，私密与禁 AI 笔记默认排除。

> 完整登录环境说明、平台权限对照与报表同步规则，详见 [社媒运营中心完整指南](docs/social-operations.md)。

---

### 5. 语义画布 · 速记卡片 · 原地文档预览

思考不止是线性的长文档。左侧 **工坊（STUDIO）** 内置完整的卡片速记与语义白板工作台，全部数据以纯本地文件保存：

<p align="center">
  <img src="docs/assets/preview-canvas.png" alt="Helm 语义画布工作台真实运行画面" width="100%" />
  <br />
  <sub>语义画布（.helm）：混排文字卡片与本地笔记嵌入，用 6 种语义连线梳理问题、文献、实验与结论</sub>
</p>

- **语义画布（`.helm`）**：内置画布集管理、实时缩略封面、6 种语义连线关系（支持 / 反驳 / 因果 / 推导 / 来源 / 顺序）、画布大纲、Markdown 导出、健康体检与画布 AI 对话。
- **速记灵感库**：无需先建文件或起标题，随时记下一闪而过的想法，按月自动归档到标准 Markdown，支持侧栏回看、AI 建议标签，以及在首页「灵感拾光」挂卡中一键延伸成正式笔记或转为待办。

---

### 6. 「拾光」拍立得照片墙：在效率之间留一片松弛

工作台不应只有待办和进度条。点击左下角拍立得卡片即可推开 **「拾光」照片墙**——阳光穿过白纱落在温暖的墙面上，木夹夹住你珍藏的瞬间，支持照片墙 / 图库 / 收藏切换与幻灯片播放。未导入个人照片前内置 24 张示例画面（不写入你的 Vault），绑定专属相册目录后即可挂上自己的照片。

<p align="center">
  <img src="docs/assets/preview-photo-wall.jpg" alt="Helm 拾光拍立得照片墙真实运行画面" width="100%" />
  <br />
  <sub>「拾光」拍立得照片墙：内置阳光木夹墙面、图库、收藏与幻灯片回看，让知识库多一角温柔留白</sub>
</p>

---

## 三层本地隐私与加密守护

Helm 把隐私边界做成架构默认，而不是事后补丁：

<p align="center">
  <img src="docs/assets/preview-secure-workspace.png" alt="Helm 单容器 AES-256-GCM 加密工作区解锁编辑画面" width="100%" />
  <br />
  <sub>单容器加密工作区（.helm-workspace）：目录结构、文件名与正文统一封装进随机名密文容器，解锁后仅在 Helm 自定义视图内存中浏览与编辑，点击「锁定」或失焦立即清空</sub>
</p>

| 防护层级 | 实现方式 | 适用场景与核心特性 |
| --- | --- | --- |
| **第一层：私密空间访问锁（「拾光」日记）** | 关联已有目录 + 至少 8 位访问密码（仅存密码校验值，不存明文密码） | 在文件树隐藏、从普通模块与 AI 上下文排除；锁定、离开页面、失焦或空闲自动关闭编辑页；文件仍以明文存于磁盘，兼容常规本地同步 |
| **第二层：多粒度 AES-256-GCM 本地加密** | 局部选区密文块（`helm-encrypted`）· 单文件密文（`.helm-file-enc`）· **整目录单容器（`.helm-workspace`）** | 文件夹一键整体加密为随机名 `helm-<UUID>.helm-workspace`，连目录树与文件名一并加密；写入后完整解密逐字节核验再删除明文；支持随时「恢复原文件夹」 |
| **第三层：Fail-Closed AI 隐私防火墙** | 发送前强制二次校验，覆盖舵豆 AI、画布 AI、卡片标签、工作上下文与社媒复盘 | 自动剔除加密容器与密文文件、Markdown 局部加密块、私密/排除目录、`helm_private: true`、`helm_ai: false` 及 YAML Frontmatter |

> **诚实边界说明**：Helm 不隐藏安全前提——API Key 经 Obsidian `saveData` 存放在本地插件配置中；JavaScript 运行时无法保证底层物理内存擦除，也无法阻止其他已启用的本地插件或系统级程序读取磁盘明文。完整加密格式与同步注意事项，请参阅 [隐私边界与加密架构说明](docs/privacy-and-security.md)。

---

## 适配任意 Obsidian Vault

Helm 从第一行设计起就面向 **任意个人或团队的 Obsidian Vault**：

- **零路径硬编码**：插件内不包含任何个人绝对路径，首次启动不会未经允许批量新建目录，也不会自动拉取尚未绑定的公开资讯。
- **按库独立运行**：目录绑定、挂卡布局、视觉主题、阅读进度、理财手记与社媒资料均按当前 Vault 独立保存。同一套 Helm 可以分别服务科研库、写作库、个人生活库或内容运营库。
- **目录换绑零焦虑**：支持绑定已有文件夹（按完整路径搜索）或新建相对路径；文件夹重命名或移动时绑定自动跟随，更换绑定仅影响后续写入，旧文件原地保留。

---

## 快速上手

### 1. 构建并安装到你的 Vault

需要 **Node.js 18+** 与 **Obsidian 1.13.0+**。

```bash
npm install
npm run build
```

将构建产物安装到目标 Vault 的插件目录：

```powershell
# Windows (PowerShell)
$env:OBSIDIAN_PLUGIN_DIR = "你的Vault路径/.obsidian/plugins/helm"
npm run install:obsidian
```

```bash
# macOS / Linux
OBSIDIAN_PLUGIN_DIR="/path/to/your-vault/.obsidian/plugins/helm" npm run install:obsidian
```

### 2. 三步开启你的日光工作台

1. **启用插件**：在 Obsidian 中进入 `设置 → 第三方插件`，启用 **Helm**，点击左侧图标栏的翠绿菱形舵轮打开工作台。
2. **绑定已有目录**：进入左下角 `设置 → 目录绑定`，优先为「今日待办、科研、文献阅读、灵感与卡片」指定你现有的文件夹（或按需新建相对路径）。
3. **编排专属挂墙**：进入 `设置 → 编辑挂卡布局` 挑选最常用的 6 张挂卡，在左下角 `外观` 切换 4 套主题与挂绳材质；按需在设置中配置 AI 服务商唤醒「舵豆 Helmie」。

<details>
<summary><strong>1 分钟体验：单容器加密工作区（合成演示数据，不触碰真实笔记）</strong></summary>

1. 在 Obsidian 命令面板搜索并运行 **「创建单容器加密工作区（合成演示数据）」**。
2. 设定一个测试密码，Helm 会在 Vault 根目录创建一个 `.helm-workspace` 文件并自动打开。
3. 解锁后即可在内存中浏览并编辑内置的虚构笔记，修改会自动重新加密写回同一个容器。
4. 点击 **「立即锁定」** 立即清空视图内存——Vault 文件树中只保留这一个密文容器文件。

</details>

---

## 详细使用文档

为保持首页清爽易读，各模块的完整操作细节、数据源白名单、排障手册与加密规范已拆分整理在 `docs/` 中：

| 文档 | 内容覆盖 |
| --- | --- |
| [阳光挂绳工作台与资讯日报指南](docs/desk-and-feeds.md) | 挂墙自适应与放大、目录绑定对照表、待办翻页与隐藏、趋势日报（GitHub / AI）与低空前沿数据源及归档策略、拾光相册与理财挂卡规则 |
| [社媒运营中心完整指南](docs/social-operations.md) | 首次启用与跨设备同步、内嵌/Chrome 登录环境、辅助发布流程、内嵌后台读取可见指标、官方授权同步与 CSV/XLSX 导入、按品牌 AI 复盘与常见问题排查 |
| [隐私边界、加密格式与本地同步](docs/privacy-and-security.md) | 私密空间「拾光」访问锁机制、原地 Office 文档预览限制、`.helm-workspace` 容器信封格式与迁移核验、AI 隐私过滤范围及跨设备同步建议 |
| [Helm 社媒授权服务（可选）](tools/social-gateway/README.md) | 自托管抖音 / B站官方数据授权网关部署说明 |

---

## 开发与验证

```bash
npm install          # 安装依赖
npm test             # 运行全部 node:test 单元测试与隐私回归测试
npm run build        # 打包 src、合并 CSS，同步更新 dist/ 与根目录发布产物
npm run verify       # 使用 Obsidian stub 验证 vendor 核心与 dist/main.js 加载
npm run check        # 发布前体检：版本号、文件一致性、源码指纹与敏感信息安全扫描
```

> 请勿手工编辑根目录的 `main.js` 与 `styles.css`，它们均由 `npm run build` 自动生成并与 `dist/` 保持逐字节一致。

---

## English Overview and Disclosures

**Helm** is a desktop & mobile (`isDesktopOnly: false`), local-first personal workspace plugin for Obsidian (`minAppVersion: 1.13.0+`) built around a sunlit hanging-card desk, customizable vault folder bindings, semantic `.helm` canvases, monthly quick-capture cards, embedded read-only Office document previews (`.docx`, `.xlsx`, `.xls`, `.csv`, `.tsv`), a multi-brand social operations hub, a Polaroid photo wall, and multi-layer local AES-256-GCM encryption (`.helm-workspace`, `.helm-file-enc`, and fenced `helm-encrypted` blocks) with a companion mascot (**Helmie**).

**Network & Platform Disclosures (for Obsidian Community Plugin Review):**
- **Desktop & Mobile Support**: Core workspace features (hanging-card desk, 4 themes, folder bindings, Helmie AI, `.helm` canvas, quick cards, photo wall, read-only Office previews, local AES-256-GCM encryption, and social planning/records) run on both Obsidian Desktop and Obsidian Mobile (iOS / Android) without Node.js dependencies at startup. Desktop-only helpers (embedded creator webviews, isolated Chrome launcher, local OS report inbox, and official gateway sync) check `Platform.isDesktopApp` and degrade gracefully on mobile.
- **Optional AI Providers**: Disabled by default. When configured by the user with their own API endpoint and key (OpenAI-compatible, Anthropic Messages, or Gemini `generateContent`), Helm requests the provider's model list and sends only user-authorized, privacy-filtered note context. Encrypted files, fenced encrypted blocks, private folders, `helm_private: true`, `helm_ai: false`, and YAML frontmatter are excluded fail-closed.
- **Optional Public Feeds**: Disabled until bound by the user. Trend Digest and Low-Altitude Frontier fetch fixed allowlisted public feeds (GitHub Trending, public AI RSS/Atom feeds, Hugging Face Daily Papers, NDRC/CAAC public disclosures, arXiv Atom, PX4 releases) without sending any vault content or paths.
- **Social Operations (Desktop-Enhanced)**: Only active when opened by the user. Planning, account records, metrics viewing, CSV/XLSX Vault imports, and manual entry work across desktop and mobile. On desktop only, Helm can optionally open embedded platform webviews (with Node integration disabled and no cookie extraction), isolated local Chrome profiles under the OS user data folder (`~/Library/Application Support/Helm Social` on macOS, `%USERPROFILE%\AppData\Local\Helm Social` on Windows) for manual platform publishing, or sync official analytics via a user-supplied self-hosted [Helm Social Gateway](tools/social-gateway/README.md) URL; scheduled dates never auto-post.
- **No Telemetry or Ads**: Helm collects zero telemetry, contains no ads, and does not auto-update outside Obsidian's plugin manager.

---

## 项目来源、致谢与 License

Helm 参考了 [R529/Noval](https://github.com/R529/Noval)，并在其工作台、速记卡片与画布代码的基础上继续演进。衷心感谢 [R529](https://github.com/R529) 开源 Noval。

Helm 在此基础上新增了阳光挂绳工作台、12 挂卡编排体系、品牌伙伴「舵豆 Helmie」、科研与文献管理、趋势日报与低空前沿、多品牌社媒运营中心、拾光拍立得照片墙、原地 Office 文档预览、私密空间访问锁与单容器 AES-256-GCM 加密工作区等核心能力。

本仓库完整保留 [Noval 的 MIT 许可证](https://github.com/R529/Noval/blob/main/LICENSE) 与原作者版权声明，详见 [LICENSE](LICENSE)。

[MIT](LICENSE) · Copyright (c) 2026 R529
