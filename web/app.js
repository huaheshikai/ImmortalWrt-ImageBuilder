const $ = id => document.getElementById(id);
const make = (tag, text, cls) => { const el = document.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };
let catalog, workflow, selected = new Set(), busy = false;
const fields = new Map();
function options(el, values) { el.replaceChildren(...values.map(([value, text]) => { const o = make('option', text); o.value = value; return o; })); }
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
    const check = make('input'); check.type = 'checkbox'; check.checked = selected.has(p.id); check.setAttribute('aria-label', p.name);
    check.addEventListener('change', () => { check.checked ? selected.add(p.id) : selected.delete(p.id); render(); });
    const body = make('div'); const title = make('div', '', 'package-title'); title.append(make('strong', p.displayName || p.name));
    if (p.default) title.append(make('span', '默认', 'tag'));
    body.append(title, make('p', p.description || p.category, 'description'), make('p', p.packages.join(' · '), 'package-tokens'));
    card.append(check, body); return card;
  }));
  $('empty').hidden = !!list.length;
  $('count').textContent = `已选 ${selected.size}`;
  $('target-summary').textContent = `${workflow.family} · ${workflow.version}`;
  const chosen = items().filter(p => selected.has(p.id));
  $('selection-summary').textContent = `${chosen.length} 组插件 · ${new Set(chosen.flatMap(p => p.packages)).size} 个软件包条目`;
  $('selected-list').replaceChildren(...chosen.map(p => { const el = make('p', p.displayName || p.name); el.append(make('small', p.packages.join(' '))); return el; }));
  $('conflict').textContent = conflict(); $('conflict').hidden = !conflict();
  $('submit').disabled = busy || !!conflict();
}
function loadWorkflow() {
  workflow = catalog.workflows.find(w => w.id === $('workflow').value);
  selected = new Set(items().filter(p => p.default).map(p => p.id));
  fields.clear(); $('parameters').replaceChildren(); $('search').value = ''; $('only-selected').checked = false;
  options($('category'), [['', '全部分类'], ...[...new Set(items().map(p => p.category))].map(x => [x, x])]);
  for (const field of workflow.inputs) {
    const label = make('label'); label.append(make('span', (field.description || field.name).trim()));
    let el;
    if (field.type === 'choice') { el = make('select'); options(el, field.options.map(x => [x, x])); el.value = field.default; }
    else { el = make('input'); el.type = field.type === 'boolean' ? 'checkbox' : field.name === 'pppoe_password' ? 'password' : 'text'; el.value = field.default; el.checked = field.default === 'true'; el.maxLength = 256; el.autocomplete = 'off'; }
    el.name = field.name; el.required = !!field.required && el.type !== 'checkbox';
    el.addEventListener('change', render); fields.set(field.name, el); label.append(el); $('parameters').append(label);
  }
  $('workflow-note').textContent = workflow.family === '无线路由器' ? '部分机型由原工作流使用快照版或 23.05.4 构建；插件兼容性以构建结果为准。' : '参数和软件包默认项来自当前仓库。';
  $('status').textContent = ''; $('actions-link').hidden = true; render();
}
function loadVersions() {
  const choices = catalog.workflows.filter(w => w.family === $('family').value);
  options($('version'), [...new Set(choices.map(w => w.version))].sort().reverse().map(v => [v, v])); loadWorkflows();
}
function loadWorkflows() { options($('workflow'), catalog.workflows.filter(w => w.family === $('family').value && w.version === $('version').value).map(w => [w.id, w.name])); loadWorkflow(); }
$('build-form').addEventListener('submit', async event => {
  event.preventDefault(); if (busy || conflict()) return;
  for (const el of fields.values()) if (!el.reportValidity()) return;
  busy = true; $('submit').textContent = '正在提交…'; $('status').textContent = '正在提交构建请求…'; $('actions-link').hidden = true; render();
  const payload = { workflow: workflow.id, inputs: inputs(), selection: [...selected] };
  try {
    const response = await fetch('/api/build', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(40000) });
    const result = await response.json(); $('status').textContent = result.message || '请求失败。';
    if (response.ok && result.actionsUrl) { $('actions-link').href = result.actionsUrl; $('actions-link').hidden = false; }
  } catch { $('status').textContent = '请求未完成。请先查看 Actions，确认是否已启动构建，再重试。'; }
  finally { payload.inputs.pppoe_password = ''; const passwordField = fields.get('pppoe_password'); if (passwordField) passwordField.value = ''; busy = false; $('submit').textContent = '开始构建 ↗'; render(); }
});
try {
  const response = await fetch('./catalog.json'); if (!response.ok) throw new Error(); catalog = await response.json();
  options($('family'), [...new Set(catalog.workflows.map(w => w.family))].map(x => [x, x])); $('family').value = 'x86-64';
  $('family').addEventListener('change', loadVersions); $('version').addEventListener('change', loadWorkflows); $('workflow').addEventListener('change', loadWorkflow);
  for (const id of ['search', 'category', 'only-selected']) $(id).addEventListener('input', render);
  $('reset').addEventListener('click', () => { selected = new Set(items().filter(p => p.default).map(p => p.id)); render(); });
  $('clear').addEventListener('click', () => { selected.clear(); render(); }); loadVersions();
} catch { $('load-error').textContent = '软件包目录加载失败，请刷新页面重试。'; $('submit').disabled = true; }
