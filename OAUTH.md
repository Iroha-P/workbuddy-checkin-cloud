# WorkBuddy 官方 OAuth 授权验证

仅用于验证你自己已获批的第三方应用。它**不能启用自动签到**。授权页由 WorkBuddy 托管，密码不经过此工具。服务器短暂接收授权码和令牌，验证后丢弃，不调用资料接口、不保存个人会话、不绑定签到存储。不会撤销已授予应用的权限，需要时请本人在平台取消授权。

## Agent 操作顺序

1. 阅读 [第三方应用要求](https://open.workbuddy.cn/docs/third-party-app) 和 [Open API](https://open.workbuddy.cn/docs/openapi)。确认有已获批应用、可注册的 HTTPS 回调地址、Cloudflare 账号以及明确的验证目的。仅使用 user.profile.readable 验证授权，平台未批准此范围时停止。公开文档尚无每日签到授权。若只想自动签到，不要为此申请无关权限或部署验证器。
2. 在干净目录审阅 package.json、src/oauth-check.mjs 和 wrangler.oauth.json。安装锁定依赖后运行 npm test 和 npm run auth:build。不要启动真实签到，不索取应用密钥。
3. 确认目标 Worker 名 workbuddy-oauth-check 未被占用。它与原签到 Worker 相互独立。本人用受信任终端登录 Cloudflare，确认部署目标后授权 Agent 运行 npm run auth:deploy。它会发布单独的 HTTPS 验证入口，缺少设置时返回 503。禁止对已有其他服务覆盖部署。
4. 由应用持有人把该服务的实际 HTTPS 源站加 /callback 登记在开放平台。仅注册精确地址。本人在 Cloudflare 控制台给**验证服务**配置 WB_CLIENT_ID、WB_CLIENT_SECRET 和 WB_REDIRECT_URI，密钥必须使用 Secret 类型。回调地址须和登记值逐字一致。不要写入代码、聊天、命令行、日志或前端。
5. 确认访问日志、调试跟踪及代理没有记录回调查询参数。验证器默认关闭 Worker 可观测性，如有外部网关须另行检查。本人在自己的受信域名打开 /login，在官方页面核对应用和权限后决定是否授权。不要把回调网址、验证码、浏览器画面或 Cookie 交给 Agent。只反馈成功或失败。
6. 成功表示单次 OAuth 授权验证完成。不要将 open_id 当成 uid，不要将 OAuth 令牌传给其他服务或当作 INITIAL_SESSION。验证后按需要取消授权并移除测试部署。不要启用定时任务。

## 限制

已发布验证入口的任何访客都可为自己发起验证，仅在受控环境短期运行，必要时限制访问。用户授权只绑定当前浏览器的一次临时状态，不能作为应用登录后的持久会话。此工具不提供代理登录、客户端令牌提取或代管服务。
