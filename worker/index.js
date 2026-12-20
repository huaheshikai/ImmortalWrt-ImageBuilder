import { handleBuild, handleStatus } from './build.js';

function secure(response) {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  headers.set('Cache-Control', 'no-store');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/api/build') {
      if (request.method !== 'POST') return secure(Response.json({ message: '请使用 POST 提交构建。' }, { status: 405, headers: { Allow: 'POST' } }));
      return secure(await handleBuild({ request, env }));
    }
    if (path === '/api/status') {
      if (request.method !== 'GET') return secure(Response.json({ message: '请使用 GET 查询构建状态。' }, { status: 405, headers: { Allow: 'GET' } }));
      return secure(await handleStatus({ request, env }));
    }
    if (path.startsWith('/api/')) return secure(Response.json({ message: '接口不存在。' }, { status: 404 }));
    return env.ASSETS.fetch(request);
  },
};
