const $ = id => document.getElementById(id);
const make = (tag, text, cls) => { const el = document.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };
const STORAGE_KEY = 'immortalwrt_active_build';
let catalog, workflow, device, selected = new Set(), selectedFamily = '', busy = false;
let activeJob = null, pollTimer = null, pollToken = 0;
const fields = new Map();

function options(el, values) {
  el.replaceChildren(...values.map(([value, text]) => {
    const o = make('option', text);
    o.value = value;
    return o;
  }));
}

const normalize = value => value.toLowerCase().replace(/[\s_\-.:]+/g, '');

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0, val = bytes;
  while (val >= 1024 && idx < units.length - 1) { val /= 1024; idx += 1; }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function resolveCurrentReleaseTag() {
  if (!workflow?.releaseTag) return '';
  const currentInputs = inputs();
  return workflow.releaseTag.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => currentInputs[key] || '');
}

function setStatus(text, tone = '') {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('is-success', tone === 'success');
  el.classList.toggle('is-error', tone === 'error');
}

function stopPolling() {
  pollToken += 1;
  if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
}

function saveJob(job) {
  try {
    if (job) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(job));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch { /* ignore storage errors */ }
}

function loadSavedJob() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const job = JSON.parse(raw);
    if (!job?.workflow || !job?.dispatchedAt) return null;
    if (Date.now() - Date.parse(job.dispatchedAt) > 45 * 60 * 1000) { saveJob(null); return null; }
    return job;
  } catch { return null; }
}

function resetTracker() {
  stopPolling();
  activeJob = null;
  $('build-tracker').hidden = true;
  $('download-list').replaceChildren();
  $('tracker-message').textContent = '';
  $('release-link').hidden = true;
}

function renderTracker(data) {
  $('build-tracker').hidden = false;
  const badge = $('tracker-badge');
  badge.classList.remove('is-success', 'is-error', 'is-running');
  if (data.status === 'completed' && data.conclusion === 'success') {
    badge.textContent = data.runNumber ? `构建 #${data.runNumber} 完成` : '固件就绪';
    badge.classList.add('is-success');
  } else if (data.status === 'completed') {
    badge.textContent = `构建失败 (${data.conclusion || 'failed'})`;
    badge.classList.add('is-error');
  } else if (data.status === 'in_progress') {
    badge.textContent = data.runNumber ? `编译中 #${data.runNumber}` : '编译中';
    badge.classList.add('is-running');
  } else if (data.status === 'queued') {
    badge.textContent = data.runNumber ? `排队中 #${data.runNumber}` : '排队中';
    badge.classList.add('is-running');
  } else if (data.status === 'waiting') {
    badge.textContent = '等待任务分配';
    badge.classList.add('is-running');
  } else {
    badge.textContent = '最近发布';
  }

  $('tracker-message').textContent = data.message || '';
  if (data.runUrl) {
    $('actions-link').href = data.runUrl;
    $('actions-link').hidden = false;
  }

  const assets = Array.isArray(data.assets) ? data.assets : [];
  $('download-list').replaceChildren(...assets.map(asset => {
    const link = make('a', '', 'download-item');
    link.href = asset.downloadUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const info = make('div', '', 'download-info');
    info.append(make('span', asset.name, 'download-name'));
    const metaParts = [formatSize(asset.size), formatTime(asset.updatedAt)].filter(Boolean);
    if (metaParts.length) info.append(make('span', metaParts.join(' · '), 'download-meta'));
    link.append(info, make('span', '下载 ↓', 'download-cta'));
    return link;
  }));

  if (data.releaseUrl) {
    $('release-link').href = data.releaseUrl;
    $('release-link').hidden = false;
  } else {
    $('release-link').hidden = true;
  }
}

async function pollBuildStatus(token) {
  if (!activeJob || token !== pollToken) return;
  const params = new URLSearchParams({ workflow: activeJob.workflow });
  if (activeJob.dispatchedAt) params.set('since', activeJob.dispatchedAt);
  if (activeJob.releaseTag) params.set('tag', activeJob.releaseTag);
  if (activeJob.runId) params.set('runId', activeJob.runId);
  try {
    const response = await fetch(`/api/status?${params.toString()}`, { signal: AbortSignal.timeout(20000) });
    if (token !== pollToken) return;
    const data = await response.json();
    if (!response.ok) {
      renderTracker({ status: 'waiting', message: data.message || '状态查询失败，稍后自动重试…', assets: [] });
      pollTimer = setTimeout(() => pollBuildStatus(token), 15000);
      return;
    }
    if (data.runId && activeJob) {
      activeJob.runId = data.runId;
      saveJob(activeJob);
    }
    renderTracker(data);
    if (data.status === 'completed') {
      saveJob(null);
      setStatus(data.message || '构建已完成。', data.conclusion === 'success' ? 'success' : 'error');
      return;
    }
    pollTimer = setTimeout(() => pollBuildStatus(token), 10000);
  } catch {
    if (token !== pollToken) return;
    renderTracker({ status: 'waiting', message: '网络波动，稍后自动重新查询构建状态…', assets: [] });
    pollTimer = setTimeout(() => pollBuildStatus(token), 15000);
  }
}

function startTracking(job, initialDelay = 4000) {
  stopPolling();
  activeJob = job;
  saveJob(job);
  const token = pollToken;
  renderTracker({ status: 'waiting', message: '已提交构建，正在自动轮询进度，完成后直接显示固件下载链接…', assets: [], runUrl: job.actionsUrl });
  pollTimer = setTimeout(() => pollBuildStatus(token), initialDelay);
}

async function fetchLatestDownloads() {
  if (!workflow || busy) return;
  stopPolling();
  activeJob = null;
  const tag = resolveCurrentReleaseTag();
  renderTracker({ status: 'waiting', message: '正在查询最近已发布的固件下载链接…', assets: [] });
  const params = new URLSearchParams({ workflow: workflow.id, mode: 'latest' });
  if (tag) params.set('tag', tag);
  try {
    const response = await fetch(`/api/status?${params.toString()}`, { signal: AbortSignal.timeout(20000) });
    const data = await response.json();
    if (!response.ok) {
      renderTracker({ status: 'completed', conclusion: 'error', message: data.message || '查询失败。', assets: [] });
      return;
    }
    renderTracker(data);
  } catch {
    renderTracker({ status: 'completed', conclusion: 'error', message: '查询超时，请稍后重试。', assets: [] });
  }
}

function renderFamilyFilters() {
  const families = ['', ...new Set(catalog.devices.map(d => d.family))];
  $('family-filters').replaceChildren(...families.map(family => {
    const active = selectedFamily === family;
    const chip = make('button', family || '全部平台', `chip${active ? ' active' : ''}`);
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(active));
    chip.addEventListener('click', () => {
      selectedFamily = family;
      if (device && family && device.family !== family) {
        device = undefined;
        workflow = undefined;
        $('next').disabled = true;
        $('chosen-device').textContent = '请选择一个型号';
      }
      renderFamilyFilters();
      renderDevices();
    });
    return chip;
  }));
}

function renderDevices() {
  const search = normalize($('device-search').value);
  const list = catalog.devices.filter(d => (!selectedFamily || d.family === selectedFamily) && (!search || normalize(`${d.name} ${d.model} ${d.family}`).includes(search)));
  const visible = list.slice(0, 60);
  $('device-count').textContent = `已适配 ${catalog.devices.length} 个型号${search || selectedFamily ? ` · 找到 ${list.length} 项` : ''}${list.length > 60 ? '（显示前 60 项）' : ''}`;
  $('device-results').replaceChildren(...visible.map(d => {
    const button = make('button', '', `device-result${device?.id === d.id ? ' chosen' : ''}`);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(device?.id === d.id));
    button.append(make('strong', d.name), make('span', d.family, 'hint'));
    button.addEventListener('click', () => {
      if (device?.id !== d.id) { workflow = undefined; fields.clear(); }
      device = d;
      $('chosen-device').textContent = `已选择：${d.name}（${d.family}）`;
      $('next').disabled = false;
      renderDevices();
    });
    return button;
  }));
  $('device-empty').hidden = !!list.length;
}

function stage(build) {
  $('device-stage').hidden = build;
  $('build-stage').hidden = !build;
  $('step-device').classList.toggle('active', !build);
  $('step-packages').classList.toggle('active', build);
  $('step-device').removeAttribute('aria-current');
  $('step-packages').removeAttribute('aria-current');
  $(build ? 'step-packages' : 'step-device').setAttribute('aria-current', 'step');
}

function items() { return catalog.packages[workflow.version]; }
function inputs() { return Object.fromEntries([...fields].map(([key, el]) => [key, el.type === 'checkbox' ? String(el.checked) : el.value])); }

function conflict() {
  const tokens = new Set(items().filter(p => selected.has(p.id)).flatMap(p => p.packages));
  if (tokens.has('luci-app-run') && tokens.has('luci-app-quickfile')) return 'Run 安装器与 Quickfile 配置冲突，请取消其中一项。';
  if (tokens.has('luci-app-clashoo') && tokens.has('luci-i18n-nikki-zh-cn')) return 'Clashoo 与 Nikki 配置冲突，请取消其中一项。';
  if (inputs().skip_imagebuilder === 'true' && selected.size) return '跳过 ImageBuilder 将无法集成插件，请清空选择或关闭该选项。';
  return '';
}

function render() {
  const search = $('search').value.trim().toLowerCase();
  const list = items().filter(p => (!search || `${p.name} ${p.displayName} ${p.description} ${p.packages.join(' ')}`.toLowerCase().includes(search)) && (!$('category').value || p.category === $('category').value) && (!$('only-selected').checked || selected.has(p.id)));
  $('packages').replaceChildren(...list.map(p => {
    const card = make('label', '', `package${selected.has(p.id) ? ' chosen' : ''}`);
    const check = make('input');
    check.type = 'checkbox';
    check.checked = selected.has(p.id);
    check.disabled = busy;
    check.setAttribute('aria-label', p.name);
    check.addEventListener('change', () => {
      check.checked ? selected.add(p.id) : selected.delete(p.id);
      render();
    });
    card.append(check, make('strong', p.displayName || p.name));
    return card;
  }));
  $('empty').hidden = !!list.length;
  $('count').textContent = `已选 ${selected.size} / ${items().length}`;
  $('target-summary').textContent = `${device.name} · ${workflow.distro === 'openwrt' ? 'OpenWrt' : 'ImmortalWrt'} ${workflow.version}`;
  const chosen = items().filter(p => selected.has(p.id));
  $('selection-summary').textContent = `已选择 ${chosen.length} 组软件包`;
  $('selected-list').replaceChildren(...chosen.map(p => make('strong', p.displayName || p.name)));
  const warning = conflict();
  $('conflict').textContent = warning;
  $('conflict').hidden = !warning;
  $('submit').disabled = busy || !!warning;
  for (const id of ['version', 'workflow', 'change-device', 'reset', 'clear', 'fetch-latest']) $(id).disabled = busy;
  for (const el of fields.values()) el.disabled = busy;
}

function loadWorkflow() {
  const next = catalog.workflows.find(w => w.id === $('workflow').value);
  if (workflow?.id === next.id) { render(); return; }
  workflow = next;
  selected = new Set(items().filter(p => p.default).map(p => p.id));
  fields.clear();
  $('parameters').replaceChildren();
  $('search').value = '';
  $('only-selected').checked = false;
  options($('category'), [['', '全部分类'], ...[...new Set(items().map(p => p.category))].map(x => [x, x])]);
  for (const field of workflow.inputs) {
    const label = make('label');
    label.append(make('span', (field.description || field.name).trim()));
    let el;
    if (field.type === 'choice') {
      el = make('select');
      options(el, field.options.map(x => [x, x]));
      el.value = field.default;
    } else {
      el = make('input');
      el.type = field.type === 'boolean' ? 'checkbox' : field.name === 'pppoe_password' ? 'password' : 'text';
      el.value = field.default;
      el.checked = field.default === 'true';
      el.maxLength = 256;
      el.autocomplete = 'off';
    }
    el.name = field.name;
    el.required = !!field.required && el.type !== 'checkbox';
    fields.set(field.name, el);
    if (field.name === device.inputName) { el.value = device.model; continue; }
    el.addEventListener('change', render);
    label.append(el);
    $('parameters').append(label);
  }
  const notes = [];
  if (workflow.distro === 'openwrt') notes.push('官方 OpenWrt 内核镜像，自动叠加 ImmortalWrt 用户态扩展源（packages/luci）以兼容常用插件，并预置中文 LuCI。');
  if (workflow.family === '无线路由器') notes.push('部分机型由现有构建流程使用快照版或 23.05 分支构建。');
  $('workflow-note').textContent = notes.join(' ');
  setStatus('');
  $('actions-link').hidden = true;
  resetTracker();
  const saved = loadSavedJob();
  const currentTag = resolveCurrentReleaseTag();
  if (saved && saved.workflow === workflow.id && (!currentTag || saved.releaseTag === currentTag)) {
    startTracking(saved, 500);
  }
  render();
}

function loadWorkflows() {
  const choices = catalog.workflows.filter(w => device.workflows.includes(w.id) && w.version === $('version').value);
  options($('workflow'), choices.map(w => [w.id, `${w.distro === 'openwrt' ? 'OpenWrt' : 'ImmortalWrt'} · ${w.name}`]));
  $('workflow-label').hidden = choices.length === 1;
  const preferred = workflow && choices.find(w => w.distro === workflow.distro);
  if (preferred) $('workflow').value = preferred.id;
  loadWorkflow();
}

function startCustomization() {
  if (!device) return;
  const choices = catalog.workflows.filter(w => device.workflows.includes(w.id));
  options($('version'), [...new Set(choices.map(w => w.version))].sort().reverse().map(v => [v, v]));
  if (workflow && choices.some(w => w.id === workflow.id)) $('version').value = workflow.version;
  $('device-title').textContent = device.name;
  $('device-platform').textContent = device.family;
  loadWorkflows();
  stage(true);
  $('search').focus();
}

$('build-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!workflow || busy || conflict()) return;
  for (const el of fields.values()) if (!el.reportValidity()) return;
  busy = true;
  $('submit').textContent = '正在提交…';
  setStatus('正在提交构建请求…');
  $('actions-link').hidden = true;
  resetTracker();
  render();
  const payload = { workflow: workflow.id, inputs: inputs(), selection: [...selected] };
  try {
    const response = await fetch('/api/build', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(40000),
    });
    const result = await response.json();
    setStatus(result.message || '请求失败。', response.ok ? 'success' : 'error');
    if (response.ok && result.actionsUrl) {
      $('actions-link').href = result.actionsUrl;
      $('actions-link').hidden = false;
    }
    if (response.ok && result.dispatchedAt) {
      startTracking({
        workflow: result.workflow || workflow.id,
        dispatchedAt: result.dispatchedAt,
        releaseTag: result.releaseTag || resolveCurrentReleaseTag(),
        runId: '',
        actionsUrl: result.actionsUrl || '',
      }, 4000);
    }
  } catch {
    setStatus('请求未完成。请先查看 Actions，确认是否已启动构建，再重试。', 'error');
  } finally {
    payload.inputs.pppoe_password = '';
    const passwordField = fields.get('pppoe_password');
    if (passwordField) passwordField.value = '';
    busy = false;
    $('submit').textContent = '开始构建 ↗';
    render();
  }
});

try {
  const response = await fetch('./catalog.json');
  if (!response.ok) throw new Error();
  catalog = await response.json();
  $('device-search').addEventListener('input', () => {
    device = undefined;
    workflow = undefined;
    $('next').disabled = true;
    $('chosen-device').textContent = '请选择一个型号';
    renderDevices();
  });
  $('device-search').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      if (device) startCustomization();
      else {
        const results = $('device-results').querySelectorAll('button');
        if (results.length === 1) { results[0].click(); startCustomization(); }
      }
    }
  });
  $('next').addEventListener('click', startCustomization);
  $('change-device').addEventListener('click', () => { stopPolling(); stage(false); $('device-search').focus(); });
  $('version').addEventListener('change', loadWorkflows);
  $('workflow').addEventListener('change', loadWorkflow);
  $('fetch-latest').addEventListener('click', fetchLatestDownloads);
  $('refresh-status').addEventListener('click', () => {
    if (activeJob) { stopPolling(); pollBuildStatus(pollToken); }
    else fetchLatestDownloads();
  });
  for (const id of ['search', 'category', 'only-selected']) $(id).addEventListener('input', render);
  $('reset').addEventListener('click', () => { selected = new Set(items().filter(p => p.default).map(p => p.id)); render(); });
  $('clear').addEventListener('click', () => { selected.clear(); render(); });
  renderFamilyFilters();
  renderDevices();
} catch {
  $('load-error').textContent = '设备与软件包目录加载失败，请刷新页面重试。';
  $('next').disabled = true;
  $('submit').disabled = true;
}
