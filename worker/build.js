import catalog from './catalog.json' with { type: 'json' };

const repo = 'huaheshikai/ImmortalWrt-ImageBuilder';
const downloadProxy = 'https://gh.321122.xyz/';
const reply = (status, message, extra = {}) => Response.json({ message, ...extra }, { status, headers: { 'Cache-Control': 'no-store' } });

export function formatDownloadUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('https://')) return '';
  return url.startsWith(downloadProxy) ? url : `${downloadProxy}${url}`;
}
const githubHeaders = token => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'ImmortalWrt-Workers',
  'Content-Type': 'application/json',
});

export function resolveReleaseTag(workflow, inputs = {}) {
  if (!workflow?.releaseTag) return '';
  return workflow.releaseTag.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => inputs[key] ?? '');
}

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

export async function handleBuild({ request, env }) {
  if (!env.GITHUB_TOKEN) return reply(503, '当前 Worker 版本未读取到 GITHUB_TOKEN。请在此 Worker 的设置 → 变量和机密中添加同名运行时机密，并部署到当前访问的环境。');
  if (request.headers.get('Origin') !== new URL(request.url).origin) return reply(403, '请求来源不允许。');
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return reply(415, '请使用 JSON 提交。');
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
  const headers = githubHeaders(env.GITHUB_TOKEN);
  try {
    const metadata = await fetch(`https://api.github.com/repos/${repo}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!metadata.ok) return reply(502, '无法读取目标仓库，请检查 GitHub Token 的仓库权限。');
    const { default_branch: ref } = await metadata.json();
    if (typeof ref !== 'string' || !ref) return reply(502, '无法读取仓库默认分支。');
    const dispatchedAt = new Date().toISOString();
    const response = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(build.workflow.id)}/dispatches`, {
      method: 'POST', headers, body: JSON.stringify({ ref, inputs: build.inputs }), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return reply(502, response.status === 422 ? '工作流参数不匹配，请确认默认分支已更新到网页对应的版本。' : 'GitHub 拒绝了构建请求，请检查 Token 的 Actions 写入权限。');
    const releaseTag = resolveReleaseTag(build.workflow, build.inputs);
    return reply(202, '构建请求已提交，正在自动跟踪进度并在完成后展示固件下载链接。', {
      actionsUrl: `https://github.com/${repo}/actions/workflows/${build.workflow.id}`,
      workflow: build.workflow.id,
      dispatchedAt,
      releaseTag,
    });
  } catch { return reply(502, 'GitHub 请求未完成；请先检查 Actions，确认是否已启动构建，再重试。'); }
}

function mapAssets(release, minUpdatedMs = 0) {
  const all = (release?.assets || [])
    .filter(a => typeof a?.browser_download_url === 'string' && a.browser_download_url.startsWith('https://'))
    .map(a => ({ name: String(a.name || ''), size: Number(a.size || 0), updatedAt: String(a.updated_at || ''), downloadUrl: formatDownloadUrl(a.browser_download_url) }))
    .sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
  const fresh = minUpdatedMs ? all.filter(a => Date.parse(a.updatedAt || 0) >= minUpdatedMs) : all;
  return { assets: (fresh.length ? fresh : all).slice(0, 12), totalAssets: all.length, filteredFresh: Boolean(minUpdatedMs && fresh.length) };
}

async function fetchRelease(tag, headers) {
  if (!tag) return null;
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, {
    headers, signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('release_fetch_failed');
  return response.json();
}

export async function handleStatus({ request, env }) {
  if (!env.GITHUB_TOKEN) return reply(503, '当前 Worker 版本未读取到 GITHUB_TOKEN。请配置运行时机密后再查询构建状态。');
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return reply(403, '请求来源不允许。');
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite && !['same-origin', 'none'].includes(fetchSite)) return reply(403, '请求来源不允许。');

  const workflowId = url.searchParams.get('workflow') || '';
  const workflow = catalog.workflows.find(w => w.id === workflowId);
  if (!workflow) return reply(400, '未知工作流。');

  const tag = url.searchParams.get('tag') || resolveReleaseTag(workflow);
  if (tag && !/^[a-zA-Z0-9._-]{1,128}$/.test(tag)) return reply(400, 'Release 标签格式无效。');

  const mode = url.searchParams.get('mode') === 'latest' ? 'latest' : 'track';
  const runId = url.searchParams.get('runId') || '';
  if (runId && !/^\d{1,20}$/.test(runId)) return reply(400, '无效的构建任务编号。');

  const sinceRaw = url.searchParams.get('since') || '';
  const sinceMs = sinceRaw ? Date.parse(sinceRaw) : 0;
  if (sinceRaw && Number.isNaN(sinceMs)) return reply(400, '无效的时间参数。');

  const headers = githubHeaders(env.GITHUB_TOKEN);
  const actionsUrl = `https://github.com/${repo}/actions/workflows/${workflow.id}`;

  try {
    if (mode === 'latest') {
      const [release, runsResp] = await Promise.all([
        fetchRelease(tag, headers),
        fetch(`https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflow.id)}/runs?event=workflow_dispatch&per_page=1`, {
          headers, signal: AbortSignal.timeout(15000),
        }),
      ]);
      const latestRun = runsResp.ok ? (await runsResp.json()).workflow_runs?.[0] : null;
      const mapped = release ? mapAssets(release, 0) : { assets: [], totalAssets: 0 };
      return reply(200, mapped.assets.length ? '已获取最新已发布固件，可直接点击下载。' : '该工作流暂未找到已发布的固件，请先提交构建。', {
        status: latestRun?.status || (mapped.assets.length ? 'completed' : 'none'),
        conclusion: latestRun?.conclusion || null,
        runId: latestRun ? String(latestRun.id) : '',
        runNumber: latestRun?.run_number || null,
        runUrl: latestRun?.html_url || actionsUrl,
        createdAt: latestRun?.created_at || '',
        updatedAt: latestRun?.updated_at || '',
        actionsUrl,
        releaseTag: tag,
        releaseUrl: release?.html_url || '',
        assets: mapped.assets,
        totalAssets: mapped.totalAssets,
      });
    }

    let run = null;
    if (runId) {
      const response = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}`, {
        headers, signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) return reply(502, '无法查询构建状态，请检查 GitHub Token 的 Actions 读取权限。');
      run = await response.json();
    } else {
      const response = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflow.id)}/runs?event=workflow_dispatch&per_page=10`, {
        headers, signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) return reply(502, '无法查询构建列表，请检查 GitHub Token 的 Actions 读取权限。');
      const data = await response.json();
      const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
      run = sinceMs ? runs.find(r => Date.parse(r.created_at || 0) >= sinceMs - 15000) || null : runs[0] || null;
    }

    if (!run) {
      return reply(200, '已提交到 GitHub Actions，正在等待分配构建任务…', {
        status: 'waiting', conclusion: null, runId: '', actionsUrl, releaseTag: tag, assets: [],
      });
    }

    const base = {
      status: run.status || 'queued',
      conclusion: run.conclusion || null,
      runId: String(run.id),
      runNumber: run.run_number || null,
      runUrl: run.html_url || actionsUrl,
      createdAt: run.created_at || '',
      updatedAt: run.updated_at || '',
      actionsUrl,
      releaseTag: tag,
    };

    if (run.status !== 'completed') {
      const msg = run.status === 'queued'
        ? `构建 #${run.run_number} 已排队，等待空闲 Runner…`
        : `构建 #${run.run_number} 正在编译固件，完成后将自动显示下载链接…`;
      return reply(200, msg, { ...base, assets: [] });
    }

    if (run.conclusion !== 'success') {
      return reply(200, `构建 #${run.run_number} 未成功（${run.conclusion || 'failed'}），请查看 Actions 日志。`, { ...base, assets: [] });
    }

    const release = await fetchRelease(tag, headers);
    const minUpdatedMs = Date.parse(run.created_at || 0) ? Date.parse(run.created_at) - 60000 : 0;
    const mapped = release ? mapAssets(release, minUpdatedMs) : { assets: [], totalAssets: 0 };
    const msg = mapped.assets.length
      ? `构建 #${run.run_number} 已完成！可直接点击下方链接下载固件。`
      : `构建 #${run.run_number} 已完成，暂未读取到 Release 文件，请点击链接查看。`;
    return reply(200, msg, {
      ...base,
      releaseUrl: release?.html_url || '',
      assets: mapped.assets,
      totalAssets: mapped.totalAssets,
    });
  } catch {
    return reply(502, '查询构建状态超时或失败，稍后将自动重试。');
  }
}
