# Cloudflare Pages 固件工坊

中文页面按设备与版本展示现有 15 条工作流，从 `shell/custom-packages.sh`（24.10）和 `shell/apk-custom-packages.sh`（25.12）自动生成插件目录。Pages Functions 调用固定仓库 `huaheshikai/ImmortalWrt-ImageBuilder` 默认分支的 Actions。

## 部署

1. 将本次修改提交并推送到目标仓库默认分支，确保新增的 `package_selection` 输入已上线。
2. 在 Cloudflare 中创建 **Pages** 项目，连接此 GitHub 仓库。选择无框架，项目根目录为仓库根目录，构建命令为 `pip install -r requirements-pages.txt && npm ci && npm run build`，输出目录为 `dist`。使用 Node.js 22 或更新版本及 Python 3。
3. 在项目设置中添加 **加密密钥** `GITHUB_TOKEN`。GitHub fine-grained Token 仅选择当前仓库，授予 Actions 读写及 Contents 读取权限；按 GitHub 要求完成组织批准，并设置有效期。
4. `wrangler.toml` 配置 `BUILD_LIMITER` 限流绑定：同一 IP 每分钟最多 5 次提交。绑定缺失时接口拒绝构建。Cloudflare 的限流为地域内近似计数，不是全局构建配额；有多人使用时建议同时在 Cloudflare 安全规则设置 `/api/build` 限流。
5. 重新部署，在正式 Pages 域名选择插件并提交，前往 Actions 检查排队及构建结果，从 Releases 下载固件。

### 使用命令行部署

本项目是 Pages 项目，部署命令为 `wrangler pages deploy`。仓库已提供 `npm run deploy`，会先生成静态页面和软件包目录，再上传 Pages 静态资源与 Functions。

```bash
pip install -r requirements-pages.txt
npm ci
npx wrangler login
npm run deploy
```

默认 Pages 项目名为 `immortalwrt-builder`。已有项目使用不同名称时，执行 `npm run build` 后运行 `npx wrangler pages deploy dist --project-name 你的项目名`。

如果 Cloudflare 的构建设置显示部署命令 `npx wrangler deploy`，需要改为 `npx wrangler pages deploy dist --project-name immortalwrt-builder`；构建命令继续使用上面的依赖安装与构建命令。若当前创建的是 Workers 项目，请返回 **Workers & Pages** 创建 **Pages** 项目，连接仓库并设置输出目录 `dist`。Pages Git 集成会自动部署构建结果，无需另设部署命令。

预览环境也需要独立配置密钥；不需要可用构建的预览环境应保持密钥为空。不要将密钥放入构建变量、代码、静态文件或 Git。页面不保存 PPPoE 凭据；后端不记录请求体。构建中的 PPPoE 配置仍会写入最终固件，下载者能够读取。

## 本地开发与验证

```bash
pip install -r requirements-pages.txt
npm ci
npm run build
npm test
npm run dev
```

本地需创建被 Git 忽略的 `.dev.vars`，设置 `GITHUB_TOKEN`。页面由 Wrangler 同时提供静态资源和 Functions。自动化接口测试模拟 GitHub，不触发实际固件构建。浏览器交互验证可在本地服务运行时执行 `uv run --with playwright python tests/browser.py`；首次使用先执行 `uv run --with playwright python -m playwright install chromium`。

目录生成在构建时执行；修改工作流或软件包脚本后需要重新构建部署。`functions/catalog.json` 和 `dist/` 是生成文件。

## 选择与兼容规则

- 每条脚本中的包组合对应一组插件；依赖包和 `-包名` 排除项一起传递，重复包去重。目录不执行 Shell。
- 工作流未传 `package_selection` 时保留原脚本；传 `[]` 清空可选插件；自定义选择在商店和 Docker 集成之前应用。基础包、设备专用包仍由原构建脚本管理。
- Run 与 Quickfile、Clashoo 与 Nikki 禁止同时选择；跳过 ImageBuilder 时须清空插件。首页插件可能依赖商店，取消商店开关不能排除该依赖。
- 无线路由器部分机型仍沿用原工作流的旧版或快照构建。页面显示的是工作流版本系列，插件安装可用性以 ImageBuilder 结果为准。
- 现有工作流会把部分参数插入 Shell。网页接口拒绝 Shell 特殊字符；PPPoE 账号密码暂不支持空白字符及引号、美元符等特殊字符。原有 Actions 手动运行入口保持不变。
- 提交返回表示 GitHub 已接受请求，不表示固件构建成功；网络中断后应先检查 Actions 再重试，避免重复构建。
- 首版没有账户系统、全局构建配额或逐次构建状态轮询。应用不内置身份验证，由部署者自行添加访问验证；构建目标固定为当前仓库；修改目标仓库需同步更改后端与页面链接并重新部署。
