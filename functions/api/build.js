import catalog from '../catalog.json' with { type: 'json' };

const repo = 'huaheshikai/ImmortalWrt-ImageBuilder';
const reply = (status, message, extra = {}) => Response.json({ message, ...extra }, { status, headers: { 'Cache-Control': 'no-store' } });

export function validateBuild(body) {
  const workflow = catalog.workflows.find(w => w.id === body.workflow);
  if (!workflow) throw new Error('未知工作流，请刷新页面。');
  if (!body.inputs || typeof body.inputs !== 'object' || Array.isArray(body.inputs)) throw new Error('构建参数格式错误。');
  if (Object.keys(body.inputs).some(key => !workflow.inputs.some(f => f.name === key))) throw new Error('包含未知构建参数。');
  const inputs = {};
  for (const field of workflow.inputs) {
    const value = body.inputs[field.name] ?? field.default;
    if (typeof value !== 'string' || value.length > 256) throw new Error('构建参数格式错误。');
    if (field.required && !value) throw new Error(`请填写 ${field.name}。`);
    if (field.type === 'choice' && !field.options.includes(value)) throw new Error(`无效选项：${field.name}。`);
    if (field.type === 'boolean' && !['true', 'false'].includes(value)) throw new Error(`无效开关：${field.name}。`);
    // Existing workflows interpolate input into shell source. Reject shell syntax at this boundary.
    if (/[\r\n\x00-\x1f\x7f"'`$\\;&|<>()!*?{}\[\]#~]/u.test(value)) throw new Error(`${field.name} 含有现有构建脚本不支持的特殊字符。`);
    if (field.name.startsWith('pppoe_') && /\s/u.test(value)) throw new Error('PPPoE 账号和密码暂不支持空白字符。');
    if (field.name === 'custom_router_ip' && (!/^\d{1,3}(\.\d{1,3}){3}$/.test(value) || value.split('.').some(x => Number(x) > 255))) throw new Error('请输入有效的 IPv4 管理地址。');
    inputs[field.name] = value;
  }
  if (inputs.enable_pppoe === 'yes' && (!inputs.pppoe_account || !inputs.pppoe_password)) throw new Error('启用 PPPoE 时必须填写账号和密码。');
  if (!Array.isArray(body.selection) || body.selection.length > 300 || body.selection.some(x => typeof x !== 'string')) throw new Error('软件包选择格式错误。');
  const items = catalog.packages[workflow.version];
  const ids = [...new Set(body.selection)];
  if (ids.some(id => !items.some(p => p.id === id))) throw new Error('包含未知插件，请刷新页面。');
  const tokens = new Set(ids.flatMap(id => items.find(p => p.id === id).packages));
  for (const [a, b] of [['luci-app-run', 'luci-app-quickfile'], ['luci-app-clashoo', 'luci-i18n-nikki-zh-cn']]) {
    if (tokens.has(a) && tokens.has(b)) throw new Error(`${a} 与 ${b} 不能同时集成。`);
  }
  if (inputs.skip_imagebuilder === 'true' && ids.length) throw new Error('跳过 ImageBuilder 时无法选择插件，请清空插件或关闭此选项。');
  inputs.package_selection = JSON.stringify(ids);
  return { workflow, inputs };
}

export async function onRequestPost({ request, env }) {
  if (!env.GITHUB_TOKEN) return reply(503, '服务尚未配置构建密钥。');
  if (request.headers.get('Origin') !== new URL(request.url).origin) return reply(403, '请求来源不允许。');
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return reply(415, '请使用 JSON 提交。');
  // A fail-closed, deployment-configured Cloudflare rate limiting binding.
  if (!env.BUILD_LIMITER) return reply(503, '服务尚未配置请求限流。');
  const limit = await env.BUILD_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
  if (!limit.success) return reply(429, '请求过于频繁，请一分钟后重试。');
  let body;
  try {
    const reader = request.body?.getReader();
    if (!reader) return reply(400, '请求内容为空。');
    const chunks = []; let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 32768) { await reader.cancel(); return reply(413, '请求内容过大。'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    body = JSON.parse(new TextDecoder().decode(bytes));
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, '请求内容格式错误。');
  } catch { return reply(400, '请求内容格式错误。'); }
  let build;
  try { build = validateBuild(body); } catch (error) { return reply(400, error.message); }
  const headers = { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ImmortalWrt-Pages', 'Content-Type': 'application/json' };
  try {
    const metadata = await fetch(`https://api.github.com/repos/${repo}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!metadata.ok) return reply(502, '无法读取目标仓库，请检查 GitHub Token 的仓库权限。');
    const { default_branch: ref } = await metadata.json();
    if (typeof ref !== 'string' || !ref) return reply(502, '无法读取仓库默认分支。');
    const response = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(build.workflow.id)}/dispatches`, {
      method: 'POST', headers, body: JSON.stringify({ ref, inputs: build.inputs }), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return reply(502, response.status === 422 ? '工作流参数不匹配，请确认默认分支已更新到网页对应的版本。' : 'GitHub 拒绝了构建请求，请检查 Token 的 Actions 写入权限。');
    return reply(202, '构建请求已提交，请在 Actions 查看排队状态和构建结果。', { actionsUrl: `https://github.com/${repo}/actions/workflows/${build.workflow.id}` });
  } catch { return reply(502, 'GitHub 请求未完成；请先检查 Actions，确认是否已启动构建，再重试。'); }
}
