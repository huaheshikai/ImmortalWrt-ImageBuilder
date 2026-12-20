# Cloudflare Workers 固件工坊

前端和 `/api/build` 接口部署到同一个 Cloudflare Worker。Workers Static Assets 提供页面、样式及软件包目录，Worker 验证构建参数后调用固定仓库 `huaheshikai/ImmortalWrt-ImageBuilder` 默认分支的 GitHub Actions。应用不内置密码或身份验证，由部署者自行添加。

## 在现有 Workers 项目部署

继续使用现有的 `immortalwrt-imagebuilder` 项目及其 `workers.dev` 域名。无需创建 Pages 项目。

1. 将最新修改提交并推送到目标仓库，确保默认分支的工作流已支持 `package_selection`。
2. Workers 的 Git 构建设置使用仓库根目录，配置：

   **构建命令**
   ```bash
   pip install -r requirements-web.txt && npm ci && npm run build
   ```

   **部署命令**
   ```bash
   npx wrangler deploy
   ```

3. 在 Worker 的 **设置 → 变量和机密** 添加运行时加密密钥 `GITHUB_TOKEN`。GitHub fine-grained Token 仅选择目标仓库，授予 Actions 读写、Contents 读取权限。这个 Token 用于 GitHub 构建，不是 Cloudflare 部署凭据。
4. 重新部署，访问原来的 `workers.dev` 域名，搜索并选择软路由型号，点击下一步选择软件包，再提交构建。GitHub Actions 中查看构建结果，Releases 中下载固件。

`wrangler.toml` 的 `name` 必须与现有 Worker 名称一致，当前为 `immortalwrt-imagebuilder`。使用 Node.js 22 或更新版本及 Python 3。Wrangler 自动上传 `dist` 的静态资源并打包 `worker/index.js`；无需单独配置 Pages 输出目录或 Pages API 权限。

构建预览若配置独立部署命令，可使用 `npx wrangler versions upload`。生产和预览环境的访问控制及运行时密钥由部署者分别管理。

### 已配置 GITHUB_TOKEN 仍提示缺少密钥

此提示表示处理请求的 Worker 版本未读取到运行时 `GITHUB_TOKEN`，此时尚未请求 GitHub，与 Token 的仓库权限无关。

- 在当前访问域名对应的 Worker **设置 → 变量和机密** 中，使用精确名称 `GITHUB_TOKEN`，类型选择 **机密**，填写非空 Token，并完成保存和部署；只保存到尚未部署的版本不会更新线上服务。
- 确认访问的是已部署该机密的生产域名或预览版本。独立环境需分别配置，旧版本预览链接不会自动变成新版本。
- Workers Builds 的构建变量、GitHub 仓库 Secrets 和本地 Shell 环境变量不会自动成为 Worker 的运行时绑定。
- `wrangler.toml` 使用 `keep_vars = true` 保留控制台配置的普通运行时变量；Token 仍应保存为机密。Wrangler 默认不会删除已部署的机密。

也可在仓库根目录执行 `npx wrangler secret put GITHUB_TOKEN`，按提示输入 Token，将运行时机密更新到配置中的 Worker。独立命名环境需附加对应的 `--env` 参数。不要把 Token 粘贴到命令参数、源码或聊天中。

## 本地开发与命令行部署

```bash
pip install -r requirements-web.txt
npm ci
npm run build
npm test
npm run dev
```

本地创建被 Git 忽略的 `.dev.vars`，填写 `GITHUB_TOKEN`；不要将密钥放入代码或静态资源。`npm run dev` 使用 Workers 本地运行时，静态页面和接口同源。

命令行部署：

```bash
npx wrangler login
npm run deploy
```

`npm run deploy` 自动先执行构建。无人值守部署需提供匹配目标账户且有 Workers 编辑权限的 `CLOUDFLARE_API_TOKEN` 及 `CLOUDFLARE_ACCOUNT_ID`；使用 Workers Git 集成时可使用该项目的自动部署凭据。

部署前可执行 `npx wrangler deploy --dry-run` 验证 Worker 打包和静态资源配置，此命令不部署。

浏览器验证：本地 Worker 在 `127.0.0.1:8788` 运行时执行 `uv run --with playwright python tests/browser.py`；首次使用先执行 `uv run --with playwright python -m playwright install chromium`。自动化接口测试模拟 GitHub，不启动实际固件构建。

## 软件包与接口行为

- 先搜索设备型号，再进入定制步骤；设备目录来自现有工作流的机型选项，自动关联平台、版本和型号参数。软件包列表只显示加粗黑色名称，保留搜索、分类、恢复默认和冲突检查。
- 从 `shell/custom-packages.sh`（24.10）和 `shell/apk-custom-packages.sh`（25.12）生成插件目录，覆盖 32 条构建工作流（15 条 ImmortalWrt + 17 条官方 OpenWrt）。修改脚本或工作流后需重新构建部署。`worker/catalog.json` 和 `dist/` 为生成文件。
- 每条脚本包组合对应一组插件；依赖、重复包和 `-包名` 排除项一起处理。未传 `package_selection` 保留默认，`[]` 清空可选插件。基础包、Docker、商店和设备专用包仍由原脚本管理。
- Run 与 Quickfile、Clashoo 与 Nikki 禁止同时选择；跳过 ImageBuilder 时须清空插件。首页插件可能依赖商店，取消商店开关不能排除其依赖。
- 无线路由器部分机型仍使用原工作流中的旧版或快照构建，插件可用性以 ImageBuilder 结果为准。
- `/api/build` 只接受同源 JSON POST，检查工作流、插件及参数；`/api/status` 提供同源 GET 查询，自动轮询 GitHub Actions 构建进度并在构建完成后直接返回对应 Release 的固件下载链接（也可随时点击「查看最近构建下载」直接获取）；其他 API 路径返回 JSON 404，不回退到页面。请求体上限 32 KiB。
- 原工作流会把部分参数插入 Shell，接口拒绝相关特殊字符；PPPoE 账号密码暂不支持空白、引号、美元符等字符。网页不持久保存 PPPoE 凭据，后端不记录请求体；凭据仍会写入最终固件。
- 提交成功表示 GitHub 已接受请求，页面会自动轮询进度并展示编译完成后的固件直链。网络中断后可点击「刷新状态」或查看 Actions。首版没有账户系统、应用内请求限流或全局构建配额；访问验证由部署者自行配置。
