// Standalone server-side OAuth diagnostic. No binding to the check-in Worker.
const provider = 'https://www.workbuddy.cn/openapi/v2/';
const cookie = '__Host-wb-state';
const scope = 'user.profile.readable';
const clear = cookie + '=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0';

function page(message, status = 200, headers = {}) {
  return new Response(message, { status, headers: {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  }});
}

// Static copy only. Never embed provider responses or callback parameters.
function screen(title, message, action, status = 200, headers = {}) {
  const response = page(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WorkBuddy · ${title}</title><main><h1>${title}</h1>
<p>${message}</p><p>本工具只验证个人资料读取授权，不读取资料，不保存令牌，也不会启用签到。</p>
<a href="/login" rel="noreferrer">${action}</a></main></html>`, status, headers);
  response.headers.set('Content-Type', 'text/html; charset=utf-8');
  return response;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return page('Method not allowed', 405);
    if (!['/', '/login', '/callback'].includes(url.pathname)) return page('Not found', 404);
    const callback = url.origin + '/callback';
    if (url.protocol !== 'https:' || callback !== env.WB_REDIRECT_URI ||
        ![env.WB_CLIENT_ID, env.WB_CLIENT_SECRET].every(v => typeof v === "string" && v.trim())) {
      return page('未配置或回调地址不匹配。请检查服务端设置。', 503);
    }
    if (url.pathname === '/') {
      return screen('WorkBuddy 授权验证', '请确认这是本人信任的部署。下一步会前往 WorkBuddy 官方页面，请核对应用和权限。', '前往官方授权页');
    }
    if (url.pathname === '/login') {
      const state = crypto.randomUUID();
      const dest = new URL('authorize', provider);
      dest.search = new URLSearchParams({
        client_id: env.WB_CLIENT_ID, redirect_uri: callback, response_type: 'code', scope, state,
      });
      return page('', 302, {
        Location: dest.href,
        'Set-Cookie': cookie + '=' + state + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600',
      });
    }
    const values = (request.headers.get('Cookie') || '').split(';').map(s => s.trim())
      .filter(s => s.startsWith(cookie + '='));
    const query = url.searchParams;
    const state = query.get('state');
    const code = query.get('code');
    const finish = (title, msg, status) => screen(title, msg, status === 200 ? '重新验证' : '重新开始', status, { 'Set-Cookie': clear });
    if (!state || !/^[a-f0-9-]{36}$/.test(state) || query.getAll('state').length !== 1 ||
        values.length !== 1 || values[0] !== cookie + '=' + state) {
      // A stale tab must not clear a newer login cookie.
      return screen('验证已失效', '如已打开新的授权页，请回到最新页面。否则请在同一浏览器重新开始，十分钟内完成。', '重新开始', 400);
    }
    if (query.get('error') === 'access_denied' && query.getAll('error').length === 1 && !query.has('code')) {
      return finish('已取消授权', '没有交换授权码，可以关闭本页。', 400);
    }
    if (query.has('error') ||
        !code?.trim() || code.length > 2048 || query.getAll('code').length !== 1) {
      return finish('回调无效', '未能确认授权结果，请重新开始。', 400);
    }
    try {
      const res = await fetch(provider + 'token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
        body: new URLSearchParams({
          grant_type: 'authorization_code', client_id: env.WB_CLIENT_ID,
          client_secret: env.WB_CLIENT_SECRET, redirect_uri: callback, code,
        }),
      });
      if (!res.ok) throw Error();
      const grant = await res.json();
      if (typeof grant.access_token !== 'string' || !grant.access_token.trim() ||
          grant.scope !== scope || typeof grant.token_type !== 'string' || !/^bearer$/i.test(grant.token_type)) throw Error();
      // Intentionally discard the grant. No profile read, storage, or billing request.
      return finish('授权验证成功', '未获得每日签到权限。可关闭本页，如需撤销授权请到平台操作。', 200);
    } catch {
      return finish('无法确认授权结果', '请检查应用审批、回调及权限范围。', 502);
    }
  },
};
