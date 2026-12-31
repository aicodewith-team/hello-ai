# Hello AI 运维手册

[打开网站](https://hello.aicodewith.ai/) · [进入测试面板](https://dokploy.mergio.dev/dashboard/project/weYlOTN8dUE4ni8dWKgP4/environment/NnuwHcBaA5ckAQAZDuELK) · [AI 排障 Skill](.agents/skills/hello-ai-ops/SKILL.md)

## 接手后先确认目标

| 项目 | 应有值 |
| --- | --- |
| 仓库与分支 | [aicodewith-team/hello-ai](https://github.com/aicodewith-team/hello-ai) · main |
| Dokploy | dokploy.mergio.dev · MCP 连接名 dokploy-test |
| 项目 / 环境 | learn-tutorials / test |
| Application | hello-ai · `7ryQDt8i82yWEkkwPerkf` |
| 访问策略 | 公开 HTTPS，无登录弹窗。管理后台仍需认证 |

同一项目还有另一个教程应用。只操作上表中的应用。遇到同名项目时按面板域名、环境、应用 ID 三项核对。历史上曾误选 dokploy.aicodewith.com，那里登记过同一台远程主机，不能凭主机名判断面板。旧的 learn 子域名不参与本站发布。

## 首次排查

在本仓库根目录运行下面的只读检查。需要 Git 和 Python 3.9+，无需密码。

~~~sh
git remote get-url origin
git ls-remote origin refs/heads/main
python3 .agents/skills/hello-ai-ops/scripts/check.py
~~~

请在本地核对 origin，分享结果前隐藏 URL 中可能携带的凭据。探测页面为 [/](https://hello.aicodewith.ai/)、[/courses/](https://hello.aicodewith.ai/courses/)、[/courses/33/](https://hello.aicodewith.ai/courses/33/)。脚本对每页抽检同域 JS 和 CSS，检查 TLS、响应类型和页面内容，失败返回非零。若上游更改路由，先从首页确认真实链接。通过后仍要在无痕窗口打开课程、硬刷新、检查图片和本次改动，静态探测不能验证浏览器执行结果或线上版本。

## 一次发布如何完成

1. 开发者向团队 Fork 的 main 推送或合并 PR。只在本地 commit、只推功能分支或上游 Datawhale 有新提交都不会更新此分支。同步上游时先评审差异，保留署名、许可和本仓库运维文件。
2. GitHub Provider 通知 Dokploy。配置基线为 autoDeploy 开启、事件 push、分支 main、无 watchPaths 限制。文档提交也可能触发。逐次比对推送时间、提交 SHA 和触发来源，手动部署成功不能证明推送通知已送达。
3. Dokploy 拉取提交并构建镜像，Swarm 更新应用副本。Traefik 按域名转发到静态服务。Cloudflare 管理 DNS，代理开关以当前记录为准。
4. 验收要求目标 SHA 对应部署成功、当前副本稳定（通常 1/1）、域名和深链匿名通过，且能看到预期内容。记录时间、SHA、部署 ID、触发方式和检查结果。

## 本地复现构建

Dokploy 使用 Nixpacks。构建时提供 `EDGEONE=1`，执行 `npm run docs:build`，Publish Directory 填 `docs/.vitepress/dist`。Nginx 提供静态文件。下面用 Node 24 和仓库锁文件在干净工作区复现。

~~~sh
npm ci
EDGEONE=1 npm run docs:build
test -s docs/.vitepress/dist/index.html
EDGEONE=1 npm run docs:preview -- --host 127.0.0.1
~~~

[站点配置](docs/.vitepress/config.mts) 在构建时读取这个变量。缺失时 base 为 `/hello-ai/`，本域名需要 `/`。若页面空白且资源请求出现 `/hello-ai/assets/`，检查构建日志中的变量是否传给构建进程。仅改运行时变量无法修复已生成的 HTML。经授权修正后须重建。依赖失败先对比 package.json 与 package-lock.json。

[deploy.yml](.github/workflows/deploy.yml) 的目标是 GitHub Pages。判断本域名发布状态要看本项目的 Dokploy 部署记录，Pages 的绿勾或失败都不能证明本站结果。

## 按最先出现的异常定位

| 现象 | 下一步 |
| --- | --- |
| main 已更新却没有部署记录 | 对比目标 SHA 与最新记录。核对仓库所有者、分支、push 开关、路径过滤和 GitHub App 的仓库访问范围。有权限时检查 push 投递状态。先查队列，避免重复触发。 |
| Github Provider not found | 核对当前测试面板绑定的 Provider 及其仓库授权。不要复用别的实例的 ID 或扩大组织共享。 |
| exit code 1 或空日志 | 从该次 Deployment 取时间、ID 和首个原始错误。对照正确实例的 worker 日志、实际目标节点和构建目录。区分拉取、安装、构建和启动。没有 stderr 时把原因标为待查。 |
| 构建成功但没有服务，或 502/503 | 看应用运行日志、任务退出原因、监听端口、路由目标和配置挂载。若出现 invalid resolution mode: ingress，核对 Swarm endpoint mode 应为 vip，端口发布模式是另一个字段。 |
| 401 或登录弹窗 | 检查应用专属认证、Traefik 中间件、Nginx auth_basic 和残留挂载。先记录 WWW-Authenticate，不要关闭后台或全局安全策略。 |
| 首页正常，深链 404 或 JS 返回 HTML | 比对构建产物路径、大小写、尾斜杠、资源前缀和 Nginx 路由。不要把所有 404 都改写到首页。 |
| 域名解析错误、证书异常或版本旧 | 查 DNS 目标、TLS 域名、Traefik Host 规则、缓存头及 HTML 引用的资源哈希。经授权用 curl --resolve 指向已核实的测试源站对照，保留 TLS 校验。勿清全域缓存。 |

有测试机只读权限时，可在已核实的 Swarm manager 上补查。服务名从应用面板和服务清单交叉确认，避免使用显示名猜测。

~~~sh
docker service ls --format '{{.Name}} {{.Replicas}} {{.Image}}'
# 将下面占位值替换为核实过的服务名
SERVICE='REPLACE_ME'
docker service ps --no-trunc "$SERVICE"
docker service logs --tail 80 "$SERVICE"
~~~

分享日志只摘录脱敏的首个异常和时间。不要复制环境变量、令牌、完整 webhook 或认证文件。

## 恢复与回滚

先记下当前镜像、最近正常 SHA 和配置差异。已有健康副本时保留它。确认有发布权限后，若仅遗漏触发，可在确认 main 仍是目标 SHA 后对本应用手动部署一次，再单独检查触发链路。若内容回归，优先回滚到已知健康镜像（面板支持且镜像仍在时），或通过 revert PR 恢复 main。配置故障需单独恢复对应配置。禁止强推或重置共享分支。恢复后重做首次排查，并确认下一次自动发布不会带回故障。

## 交给 AI

复制下面这段到能读取仓库的助手。若客户端没有自动发现 Skill，直接让它读取指定文件。

> 请按 .agents/skills/hello-ai-ops/SKILL.md 排查 hello.aicodewith.ai。目标提交为 ___，现象和发生时间为 ___。只读核对发布链和线上结果，报告首个失败点、证据、最小修复和回滚方式。无法访问的环节请明确标注，先不要改动。

## 新手村 PostHog 埋点

只有 `EDGEONE=1` 的生产构建在 `https://hello.aicodewith.ai` 上运行时才会加载 SDK。开发服务器、其他预览域名、GitHub Pages、浏览器开启 DNT 或 GPC 时不采集。本站使用独立的本地匿名标识，不跨站合并用户，访客浏览器不请求短码接口。视频来源和受控链接透传默认关闭，独立于基础采集。

- 复用主站公开的浏览器项目令牌，默认直连 `https://us.i.posthog.com`。主站的 `/ingest` 是相对路径，新手村没有自动继承该代理。
- 暂停采集时，在构建环境设置 `VITE_HELLO_POSTHOG_ENABLED=false`，重新构建部署。可用 `VITE_HELLO_POSTHOG_KEY` 覆盖公开项目令牌。不要放个人 API Key 或管理凭据。仅在本站部署并验证同源代理后，才将 `VITE_HELLO_POSTHOG_HOST` 设为 `/ingest`。
- 使用 Node 24 运行 `npm ci`、`npm run test:analytics`、`npm run docs:build` 和 `EDGEONE=1 npm run docs:build`。两个构建会依次覆盖同一份 dist。上线前检查隐私告知及采集许可要求，确认正式访客网络能访问采集域名。

### 发布后核验

在普通浏览器打开首页，点开始学习，再从侧栏进入 02 课，滚动并点击配置教程。打开 [PostHog Activity](https://us.posthog.com/project/277915/activity/events)，筛选事件属性 `site = hello_ai` 和测试时间。用 `lesson_id = 02` 筛选第 02 课。首页与目录没有课号。每次浏览用 `page_view_id` 关联。

| 事件 | 核验方法 |
| --- | --- |
| `$pageview` | 首页、01 和 02 各一条，页内锚点不重复，路径无查询串和片段 |
| `page_left` | 切课或离开时归给旧页，`active_ms` 扣除隐藏时间，浏览器强制关闭可能丢失 |
| `scroll_depth` | `percent` 按 25、50、75、100 记录本次到达的新最高档位 |
| `ui_clicked` | `element` 区分 `open_setup_guide`、`open_api_keys`、`copy_code` 等，点击不证明复制、注册、建钥或支付成功 |

未见数据时先核对构建版本、域名和隐私设置，再检查请求是否被浏览器或网络拦截。不要为排障关闭访客隐私保护。以 Activity 中能检索到预期事件作为入库依据。

## 课程视频与推广链接

用 Node 24 和 npm，在已审核的本机副本操作。先核对分支、课程目录和视频分 P，确认 `git status --short` 中待发布的文件没有未提交修改。构建、预览、测试和页面访问均无需管理凭据。普通 `docs:build` 先做离线检查。

### 预览与授权

第 02 课和 BV 仅作演示。预览只显示播放器、候选码及文件计划。省略 `--input` 可在终端粘贴完整链接或单个官方 iframe，避免写进命令历史。不能使用 b23.tv 短链。分 P 与 cid 不确定时，重新复制对应分 P 的官方嵌入代码。

~~~sh
npm ci
npm run video:embed -- --lesson 02 --input 'https://www.bilibili.com/video/BV1362yz2E9B/'
npm run video:check
~~~

正式操作前，确认账号具备 admin、operator 或 operations 角色。使用本人获准的网站 API Key。Mac 上执行 `npm run video:key:set`，在不回显的提示中输入并回车，保存到当前用户钥匙串。用 `npm run video:auth:check` 做一次只读检查。用 `npm run video:key:clear` 仅删除本机项。钥匙串不可用时可在授权命令的隐藏提示输入，或仅向受信任的 Node 工具进程临时注入 `ACW_UTM_API_KEY`，其优先级高于钥匙串。不要在 shell 全局导出、命令参数、仓库、日志、聊天、截图、CI 或 Vite 变量中放 Key。泄漏时由持有人立即在网站撤销和更换。

### 一次嵌入

首次投放前，由运营核实既有视频的旧码、别名、四项 UTM 与启用状态，保留已审核的绑定。不要拿测试夹具当作真实旧码。仅在获准为该视频建码后运行以下命令，按提示粘贴视频，核对正式管理环境 `admin.cods.cc`、目标站点、课号、BV 及变更计划，输入提示中的完整确认文字。取消或非交互执行不会写码。

~~~sh
npm run video:embed -- --lesson 02 --apply
npm run video:check
git diff -- content/videos.json docs/.vitepress/analytics/campaigns.json
~~~

- 同课已有视频时，用 `--append` 追加，或用 `--replace 旧BV` 指定唯一的旧视频。参数放在 npm 的 `--` 后面。旧 BV 命中多个分 P 时停止，不能猜测。完全相同的播放器重跑不会重复加入。跨课、换分 P 复用同一 BV 的主码。
- `content/videos.json` 版本 1 的 `lessons` 仅存当前播放器字段。每条 `bindings` 保留 BV、公开码、四项 UTM、审核标记 `verified`、主码标记 `primary`、投放状态 `active` 和历史课号 `lessons`。同一 BV 仅一个主码。按码排序的 `docs/.vitepress/analytics/campaigns.json` 仅包含生效记录的四项 UTM。换视频不转移旧码、不删除旧投放。请勿手改派生文件、复制后台整行或直接把 iframe 粘进 Markdown。
- 仅在回读、解析和临时站点构建成功后更新文件。审核并一起提交登记与派生清单的变更，再开始下一次修改。只想重看结果时，用 `npm run video:embed -- --show BV1362yz2E9B` 离线查看对应课程及历史投放，无需再次请求接口。
- 输出的推广地址形如 `https://hello.aicodewith.ai/courses/02/?s=bili_49b1f38127127cf98e76`，状态为“待部署验证”。工具不会提交、部署或修改视频简介。按原流程评审和部署，核对视频、推广地址和主站第一跳后再投放。只有启用视频来源并命中已发布清单，课程操作才有视频维度，允许的出口才会透传短码。

### 复核、撤下与故障处理

- 获准后执行 `npm run video:check -- --remote`，逐项核对所有生效主码和别名。只有列表 GET 与只读的 POST /resolve。发现停用、丢失、冲突或解析异常时立即停止新投放。核实环境与后台启用状态，审核确认后用 `npm run video:embed -- --withdraw 短码` 预览，再加 `--apply` 确认撤下本地投放，复查并重新部署。该操作保留播放器和历史绑定，影响共用该码的所有课程，不会操作后台开关。
- 401 检查本机 Key，403 请管理员核对角色，429 按提示冷却后从查询重试。写后结果待核对时先人工核实，勿重复创建。建码后构建或磁盘失败，修复后用原 BV 重跑。回滚时还原同一版本的两份文件，重新构建、部署并刷新缓存。Git 无法撤销后台建码，切勿删除、覆盖、启停或重建已有短码。
- 工作区独占目录 `.video-publish.lock` 内完成临时构建，不覆盖现有 dist。中断或恢复失败时暂停操作，确认无发布进程后核对 Git、后台记录及该目录中的 `backup-0`（登记）、`backup-1`（清单）。人工恢复成对文件并移走残留目录，勿提交临时文件。若系统临时目录的单 BV 锁仍在占用，同样先排除其他运行中的进程。
- 离线回归用 `npm run test:video` 与 `npm run test:analytics`。前者需预装锁定版 Playwright Core 对应的 Chromium headless shell，可提前执行 `npx playwright-core install --only-shell chromium`。测试使用临时用户目录、模拟钥匙串和拦截请求，管理接口与凭据全部模拟。不要为测试配置真实 Key。

## 视频来源的全站回归与发布

### 在本机复现

使用 Node 24、锁文件对应的 Chromium headless shell 和干净的构建环境。不要注入管理凭据。先验证当前产物再切换 base，下一次构建会覆盖 `docs/.vitepress/dist`。

~~~sh
npm ci
npm run test:analytics
npm run test:video
npm run video:check
EDGEONE=0 npm run docs:build
EDGEONE=0 npm run test:e2e:analytics
EDGEONE=1 npm run docs:build
EDGEONE=1 npm run test:e2e:analytics
~~~

`test:e2e:analytics` 先用本地 dist 打开首页、目录和 48 课。根路径模拟正式域名，每页应收到一条浏览。子路径应保持静默。随后在临时副本生成 A、B 两条模拟映射和 02 课播放器。仅在该副本中，子路径测试注入模拟采集配置，去掉路由的部署前缀后传给原跟踪器。两套测试都解码 SDK 的最终请求，拦截全部页面请求及新标签第一跳。测试配置、标记和重挂载入口不进入待发布产物。

### 按视频核对课程操作

1. 在 Activity 选择相应时间范围，按 Asia/Shanghai 记下核对时刻。筛选事件属性 `site=hello_ai`、`environment=production`、`$host=hello.aicodewith.ai`。正式分析排除 `is_test=true` 或存在 `qa_run` 的记录。浏览和点击每一步都保留站点条件。
2. 选 Pageview，限定 `utm_source=bilibili`、`utm_medium=video`、`utm_campaign=hello_ai_novice`。从发布结果取 `utm_content` 选择入口视频，再按 `lesson_id` 查看实际阅读的课号。首页和目录没有课号。直接打开含播放器的课程不会自动产生视频来源。
3. 展开一条课程浏览，复制 `page_view_id`，切到 `ui_clicked` 逐条比对。主站直达按 `element` 分看，例如 `open_api_keys`、`open_usage`、`open_models`。配置文档使用 `open_setup_guide`。同页换码后点击取操作时的来源，离开仍取进入时的有效来源。点击仅说明入口被使用，文档二跳、主站到达或注册需独立证据。
4. 阅读人数按独立访客统计，按视频和实际课号分组。按浏览 ID 取最大 `scroll_depth.percent`，`page_left.active_ms` 的中位数除以 1000 得到前台秒数。操作率按同会话、同课、同视频从浏览到指定点击计算，只纳入存在该入口的课程，跨课人数不可直接相加。无分母显示“—”。
5. 直达配对两端均关闭。配对数、配对率和覆盖率均显示“未启用”。不能用公共短码、相近时间或设备信息拼接个人路径。切换站点时清除新手村专属条件。

### 发布与回滚

- 发布前记录版本、构建时间和时区、base、开关、登记与派生清单版本，保留上一版完整静态目录。默认关闭视频来源，基础采集沿用原配置。待目标入口独立验收并获准试点后，才在构建时设 `VITE_HELLO_CAMPAIGN_ENABLED=true`，按原流程重建发布。正式域名使用 `EDGEONE=1`。核对一条已批准的推广地址、播放器、实际出口和事件后再扩大范围。
- 仅来源或链接异常时，将 `VITE_HELLO_CAMPAIGN_ENABLED=false`，恢复作者链接和无视频属性的基础事件。基础采集异常时，将 `VITE_HELLO_POSTHOG_ENABLED=false`，已获许可的短码透传仍可独立工作。DNT 或 GPC 生效时两者均停止。
- 开关变化须重建、重新发布并刷新对应静态缓存。紧急回退时整体切换到相同 base 的上一版产物，保留匹配的 HTML、脚本和资源。重新加载首页、课程深链和已有会话，检查播放器、原链接、会话状态和浏览次数。记录回退前后版本与结果。不要修改后台短码或既有业务数据。

### 隔离验收记录

2026-12-31，Asia/Shanghai。新手村基线 `4ab985f`，Node 24.13.0、npm 11.6.2。按上方顺序执行八条命令，均通过。埋点单测 16/16，视频测试 62/62，离线校验和两种构建通过。两套浏览器回归各 20/20。使用模拟令牌、临时 Chromium 用户目录、模拟钥匙串和本地请求拦截。

| 用例 | 复核结果 |
| --- | --- |
| V01–V02 | 空登记构建、预览与非法输入无需凭据。模拟首次嵌入 02 课为 3 读 1 写，播放器、清单和推广地址一致。 |
| V03–V04 | 重跑 2 读 0 写，文件不变。跨课复用，追加和替换保留历史。 |
| V05–V08 | 无效凭据、权限不足、限流、冲突、并发、超时、构建和落盘失败按预期处理。恢复后复用。播放器请求无来源或身份，加载失败仍可阅读。 |
| T01–T03 | 带播放器的自然访问无来源。带 A 连点两次密钥入口、一次配置教程，分别收到两次直达和一次配置点击，均关联原浏览，每跳只有一个 A，无配对编号或额外浏览。 |
| T04–T06 | 02 → 03 → 刷新 → 返回，四个不同浏览 ID，来源均为 A。同页换 B 后点击和出口用 B，旧页离开归 A，作者自带码与锚点不变。重复、非法、未知和空闲 30 分钟后恢复原链接。 |
| T07–T08 | 拦截下载点击后从同一地址读取 PPTX，复制使用模拟剪贴板，外站不加码。最终事件未见敏感样本。拒绝存储、拒绝追踪、访问中撤回许可、预览域名、SDK 阻断、403、断网、卸载重挂和同页锚点均通过。 |
| T09 | 两套 dist 各检查首页、目录和 48 课。根路径 50 条浏览，子路径未加载 SDK。独立模拟采集构建各 50 条浏览，课号、路径和浏览 ID 符合预期。 |
| T10 | 02 课浏览、25/50/75/100 四档滚动、密钥点击和离开关联同一浏览。子路径与根路径前台时间样本分别为 344 和 369 毫秒，随操作时间变化。 |

独立本机补验中，两套产物均通过回环地址原生下载，PPTX 与原件逐字节一致。运营筛选在 36 条模拟记录中保留 6 条，分别对应 A 的 02 课直达、A 的 03 课配置教程和 B 的 02 课配置教程，排除 30 条对照。关闭采集后仍按许可透传，关闭活动后保留无来源的基础事件。两种 base 都从模拟投放目录切回基线静态目录，禁用缓存后刷新，旧活动清除，作者链接和原浏览策略恢复。

以上仅验证隔离环境和新手村发出的第一跳。配对未启用。未访问生产，未验证线上入库、文档二跳或主站注册。
