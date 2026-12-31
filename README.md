# WorkBuddy Check-in Cloud

**0.1.1 · 技术预览**　可以在本地模拟签到、续期和授权失败。默认关闭云端定时。仅凭仓库链接无法开通真实签到。

## 把这段话发给 AI Agent

> 请检查 https://github.com/Iroha-P/workbuddy-checkin-cloud 。先读 AGENTS.md，复用已有工作目录，审阅脚本后运行离线自检。分别报告测试、授权、部署和真实签到状态。缺少签到权限时停止，不向我索取任何凭据，不创建云资源，不修改已有服务。

## 自己验证

使用 Node.js 22.23.4，在仓库根目录运行。无需 npm 安装、Cloudflare 账号或 WorkBuddy 登录。

```sh
node scripts/simulate.mjs
node scripts/setup-check.mjs
```

第一条命令运行 Worker 和 OAuth 模拟测试，退出码 0 表示通过。第二条检查默认配置和测试结果。

| 自检退出码 | 含义 | 下一步 |
| --- | --- | --- |
| 2 | 本地检查通过，签到授权尚未接入 | 到此停止，不部署 |
| 1 | 默认配置或模拟测试异常 | 检查 Node 版本，查看第一条命令的失败项 |

## 为什么授权后仍不能自动签到

[官方 Open API](https://open.workbuddy.cn/docs/openapi) 暂未列出每日签到权限。[OAuth 验证器](OAUTH.md) 仅供已获批应用验证个人资料读取授权，验证后丢弃授权结果。该授权不能用于签到。不要把令牌、Cookie、回调链接或账户配置发给 Agent、仓库维护者或其他人。

## 独立部署

[部署、排错与停用](DEPLOY.md) 仅供已确认平台许可、托管许可和兼容授权来源的用户参考。每个账号使用独立的 Worker 和存储。不要连接现有生产服务，不要开启自动部署。模拟测试未验证真实登录、持久存储或签到奖励。

[变更记录](CHANGELOG.md) · [许可与上游署名](LICENSE)
