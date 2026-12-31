# 独立部署与停用

**以下仅适用于已获得自动签到许可、云端托管许可及兼容授权来源的独立实例。** 本仓库未提供这样的授权来源。缺少任何一项时请停在[离线自检](README.md)，不要创建云资源。

## 原签到 Worker 的独立部署条件
个人部署的非官方 Cloudflare Worker。使用 Cron 和 SQLite Durable Object，电脑关机后也能定时运行。仅供允许自动签到和云端托管会话的中国区个人账号使用。每个账号独立部署，默认不启用定时，不提供公开 HTTP 操作入口。上游行为可能变化，不保证签到成功或获得积分。

## 准备与部署

1. 准备 Node.js 22.23.4 与 npm。审查源码和依赖后运行以下命令。构建不会部署。

   ```sh
   npm ci
   npm test
   npm run build:disabled
   npm run build:enabled
   ```

2. 由本人使用受信任终端运行 `npx --no-install wrangler login` 授权 Cloudflare。确认目标账号有 Workers 与 SQLite Durable Objects 可用。检查 wrangler.json 的 name，首次使用必须是未占用的名称，避免覆盖已有服务。不要把个人配置推回公共仓库。

3. 重新生成关闭定时的配置，再部署。每次部署前都要重新生成配置，两个构建命令会写入同一个临时文件。

   ```sh
   node scripts/build-config.mjs disabled
   npx --no-install wrangler deploy --config .generated.wrangler.json
   ```

   在控制台检查没有 Cron，没有公开路由。空部署不会自动签到。

4. 本人在该 Worker 的 Settings → Variables and Secrets 中添加 Secret 类型的 INITIAL_SESSION。只能使用本人通过获准方式取得且允许用于该用途的会话。此仓库不提供登录工具或有效凭据。没有合规授权来源时到此为止。不要把会话粘贴到聊天、Issue、命令行参数或仓库文件。

   Secret 的值为单行 JSON 对象字符串。字段说明如下，仅列类型，不含可用值。

   | 字段 | 含义 |
   | --- | --- |
   | accessToken、refreshToken、uid | 必填非空字符串，本人当前会话和用户标识 |
   | expiresAt | 访问会话过期时间，Unix 毫秒整数 |
   | realm | 仅支持 cn |
   | revision | 初次默认 1，重新授权必须严格递增 |
   | domain、deviceToken | 可选，按授权来源提供 |

5. 本人确认后启用定时。

   ```sh
   node scripts/build-config.mjs enabled
   npx --no-install wrangler deploy --config .generated.wrangler.json
   ```

   北京时间每天 09:17、21:17 触发。按上海日期去重，遇到结果不明的提交不会当天盲目重试。核对 Cron 事件和 Worker 日志，确认 initialized 与 success 或 already_checked_in。积分查询失败不等于签到失败。完成初始化后删除临时 INITIAL_SESSION。

## 运维与退出

- **存储边界**　运行会话和任务状态保存在你自己账号下的 Durable Object。删除引导 Secret 不会删除已保存的状态。勿给不受信任的人授予部署或存储权限。
- **重新授权**　同一账号设置更高 revision 的 REAUTH_SESSION，确认 reauthorized 后删除临时 Secret。不要跨账号复用实例。刷新结果不明时先核实授权，不重放旧令牌。
- **暂停**　重复第 3 步，确认 Cron 清空。卸载前核实在途任务结束，在上游撤销授权，并按 Cloudflare 的资源管理流程处理残留状态。不要仅删除仓库。
- **升级**　固定已审查版本，先在隔离环境测试，再更新自己的 Worker。不要让公共分支推送自动部署到个人账号。

[Cloudflare 定时任务](https://developers.cloudflare.com/workers/configuration/cron-triggers/) · [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [MIT 许可与上游署名](LICENSE)

## 故障排查

| 现象 | 处理 |
| --- | --- |
| 自检退出 2 | 模拟通过，当前未接入签到授权。不要反复部署或尝试替换 OAuth 令牌。 |
| 自检退出 1 | 检查 Node 版本、默认配置和测试结果，修复后再检查。 |
| reauthorization_required 或 permission_denied | 分别核实本人授权是否过期、账号是否有权限。禁止循环重试。 |
| checkin_outcome_ambiguous_no_replay | 签到结果不明，在官方客户端核实。当天不强制重放。 |
| refresh_outcome_ambiguous_reauthorization_required | 刷新结果不明，保留保护标记，按同账号重新授权流程恢复。 |
| 同日未处理新授权 | 当天已完成或结果不明时会先去重，后续执行才会读取新授权。 |

部署成功只说明代码已上传。请分别核对定时事件、业务结果和本人客户端记录。排查时只分享状态码，不上传日志原文或回调链接。
