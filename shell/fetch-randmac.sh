#!/bin/bash
set -eo pipefail

# 用法: bash shell/fetch-randmac.sh <ipk|apk> <packages_dir>
# 需在 GitHub Actions Secrets 中配置:
#   RANDMAC_REPO          - 私有仓库路径 (格式: owner/repo，作为 Secret 配置以自动脱敏)
#   PRIVATE_PLUGINS_TOKEN - 具备该私有仓库 Contents: Read-only 权限的 Fine-grained PAT

PKG_EXT="${1:?Missing package extension (ipk or apk)}"
PACKAGES_DIR="${2:?Missing target packages directory}"

if [ -z "${RANDMAC_REPO:-}" ] || [ -z "${PRIVATE_PLUGINS_TOKEN:-}" ]; then
  echo "❌ 缺少 Actions Secret：请配置 RANDMAC_REPO 与 PRIVATE_PLUGINS_TOKEN 后再集成 luci-app-randmac" >&2
  exit 1
fi

TMP_DIR="/tmp/randmac-pkg-${PKG_EXT}"
RELEASE_JSON="${TMP_DIR}/release.json"
AUTH_CFG="${TMP_DIR}/curl.cfg"

echo "✅ 已选择 luci-app-randmac，正在从私有仓库拉取最新 ${PKG_EXT} 软件包..."
rm -rf "$TMP_DIR"
mkdir -p "$TMP_DIR" "$PACKAGES_DIR"

# 使用独立临时配置文件传递凭据，避免出现在命令行或日志中
umask 077
cat <<EOF > "$AUTH_CFG"
header = "Authorization: Bearer ${PRIVATE_PLUGINS_TOKEN}"
header = "X-GitHub-Api-Version: 2022-11-28"
header = "User-Agent: OpenWrt-ImageBuilder"
EOF

cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

curl -fsSL -K "$AUTH_CFG" \
  -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/${RANDMAC_REPO}/releases/latest" \
  -o "$RELEASE_JSON"

download_asset() {
  local asset_id="$1"
  local out_file="$2"
  curl -fsSL -K "$AUTH_CFG" \
    -H "Accept: application/octet-stream" \
    "https://api.github.com/repos/${RANDMAC_REPO}/releases/assets/${asset_id}" \
    -o "$out_file"
}

# 优先拉取整包 tar.gz，否则逐个拉取单个 .ipk / .apk 资产
ASSET_PLAN=$(python3 - "$RELEASE_JSON" "$PKG_EXT" <<'PY'
import json, sys

data = json.load(open(sys.argv[1]))
ext = sys.argv[2]
assets = data.get("assets") or []

bundle = next(
    (a for a in assets if a.get("name", "").endswith(f"-{ext}-all.tar.gz")),
    next((a for a in assets if f"-{ext}-" in a.get("name", "") and a.get("name", "").endswith(".tar.gz")), None),
)
if bundle and bundle.get("id"):
    print(f"bundle\t{bundle['id']}\t{bundle['name']}")
else:
    for a in assets:
        name = a.get("name", "")
        if name.endswith(f".{ext}") and a.get("id"):
            print(f"file\t{a['id']}\t{name}")
PY
)

if [ -z "$ASSET_PLAN" ]; then
  echo "❌ 未在私有仓库最新 Release 中找到匹配的 .${PKG_EXT} 资产" >&2
  exit 1
fi

while IFS=$'\t' read -r kind asset_id asset_name; do
  [ -n "$asset_id" ] || continue
  if [ "$kind" = "bundle" ]; then
    download_asset "$asset_id" "${TMP_DIR}/bundle.tar.gz"
    tar -xzf "${TMP_DIR}/bundle.tar.gz" -C "$TMP_DIR"
    find "$TMP_DIR" -type f -name "*.${PKG_EXT}" -exec cp -f {} "$PACKAGES_DIR/" \;
  else
    download_asset "$asset_id" "${PACKAGES_DIR}/${asset_name}"
  fi
done <<< "$ASSET_PLAN"

count=$(find "$PACKAGES_DIR" -maxdepth 1 -type f -name "*randmac*.${PKG_EXT}" | wc -l)
if [ "$count" -eq 0 ]; then
  echo "❌ 未成功提取任何 randmac .${PKG_EXT} 文件" >&2
  exit 1
fi

echo "✅ luci-app-randmac (.${PKG_EXT}) 已就绪（共 ${count} 个包）"
