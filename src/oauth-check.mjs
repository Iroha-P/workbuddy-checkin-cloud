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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return page('Method not allowed', 405);
    if (!['/', '/login', '/callback'].includes(url.pathname)) return page('Not found', 404);
    const callback = url.origin + '/callback';
    if (url.protocol !== 'https:' || callback !== env.WB_REDIRECT_URI ||
        !env.WB_CLIENT_ID || !env.WB_CLIENT_SECRET) {
      return page('未配置或回调地址不匹配。请检查服务端设置。', 503);
    }
    if (url.pathname === '/') {
      return page('WorkBuddy 官方授权验证工具。仅验证授权，不执行签到、不保存令牌。仅在自己信任的部署上，确认后访问 /login。');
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
    const finish = (msg, status) => page(msg, status, { 'Set-Cookie': clear });
    if (!state || !/^[a-f0-9-]{36}$/.test(state) || query.getAll('state').length !== 1 ||
        values.length !== 1 || values[0] !== cookie + '=' + state || query.has('error') ||
        !code || code.length > 2048 || query.getAll('code').length !== 1) {
      return finish('授权取消或验证失败。请从 /login 重新开始。', 400);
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
      if (typeof grant.access_token !== 'string' || !grant.access_token ||
          grant.scope !== scope || !/^bearer$/i.test(grant.token_type)) throw Error();
      // Intentionally discard the grant. No profile read, storage, or billing request.
      return finish('WorkBuddy 授权验证成功。令牌未保存。未获得每日签到权限，未开启签到。', 200);
    } catch {
      return finish('无法确认授权结果。请检查应用审批、回调及权限范围。', 502);
    }
  },
};
