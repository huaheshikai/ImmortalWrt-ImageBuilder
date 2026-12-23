#!/bin/bash
set -eo pipefail

cd /builder || exit 1

# 官方 OpenWrt 24.10+ / 25.12+ 容器采用动态初始化，首次运行需执行 setup.sh
if [ ! -f Makefile ] && [ -x ./setup.sh ]; then
  echo "🔧 正在初始化官方 OpenWrt ImageBuilder (setup.sh)..."
  ./setup.sh
fi

if [ ! -f Makefile ]; then
  echo "❌ 未找到 /builder/Makefile，OpenWrt ImageBuilder 初始化失败"
  exit 1
fi

OPENWRT_SERIES="${OPENWRT_SERIES:-24.10}"
TARGET_TYPE="${TARGET_TYPE:-x86-64}"
TARGET_ARCH="${TARGET_ARCH:-x86}"
PROFILE="${PROFILE:-generic}"
INCLUDE_DOCKER="${INCLUDE_DOCKER:-no}"
IS_SNAPSHOT="${IS_SNAPSHOT:-no}"

CUSTOM_PACKAGES=""
if [ "$OPENWRT_SERIES" = "25.12" ]; then
  source /builder/shell/apk-custom-packages.sh
  PKG_EXT="apk"
  echo "第三方 APK 软件包: $CUSTOM_PACKAGES"
else
  source /builder/shell/custom-packages.sh
  PKG_EXT="ipk"
  echo "第三方 IPK 软件包: $CUSTOM_PACKAGES"
fi

echo "Building OpenWrt (${OPENWRT_SERIES}) target=${TARGET_TYPE} arch=${TARGET_ARCH} profile=${PROFILE}"
echo "Include Docker: ${INCLUDE_DOCKER}"
if [ -n "${ROOTFS_PARTSIZE:-}" ]; then
  echo "ROOTFS_PARTSIZE: ${ROOTFS_PARTSIZE} MB"
fi

# 准备独立的 FILES 暂存目录，避免污染挂载的仓库目录
STAGE_FILES="/tmp/openwrt-files"
rm -rf "$STAGE_FILES"
mkdir -p "$STAGE_FILES/etc/config" "$STAGE_FILES/etc/uci-defaults"
if [ -d /builder/files ]; then
  cp -a /builder/files/. "$STAGE_FILES/"
fi
if [ -d /builder/custom ]; then
  cp -a /builder/custom/. "$STAGE_FILES/etc/config/"
fi

# 预置中文界面与上海时区首次启动脚本
if [ -f /builder/openwrt/98-openwrt-zh.sh ]; then
  cp /builder/openwrt/98-openwrt-zh.sh "$STAGE_FILES/etc/uci-defaults/98-openwrt-zh.sh"
  chmod +x "$STAGE_FILES/etc/uci-defaults/98-openwrt-zh.sh"
fi

# 写入 PPPoE 配置（不向构建日志打印凭据）
if [ -n "${ENABLE_PPPOE:-}" ]; then
  cat << EOF > "$STAGE_FILES/etc/config/pppoe-settings"
enable_pppoe=${ENABLE_PPPOE}
pppoe_account=${PPPOE_ACCOUNT:-}
pppoe_password=${PPPOE_PASSWORD:-}
EOF
fi

# 按目标类型微调官方 .config（不覆盖官方 .config，只调整镜像产出格式）
set_config() {
  local key="$1"
  local val="$2"
  if [ "$val" = "n" ]; then
    sed -i "s/^${key}=y/# ${key} is not set/" .config
  else
    if grep -q "^# ${key} is not set" .config; then
      sed -i "s/^# ${key} is not set/${key}=${val}/" .config
    elif grep -q "^${key}=" .config; then
      sed -i "s/^${key}=.*/${key}=${val}/" .config
    else
      echo "${key}=${val}" >> .config
    fi
  fi
}

if [ -f .config ]; then
  case "$TARGET_TYPE" in
    x86-64|rockchip)
      set_config CONFIG_TARGET_ROOTFS_EXT4FS n
      set_config CONFIG_TARGET_ROOTFS_SQUASHFS y
      set_config CONFIG_TARGET_IMAGES_GZIP y
      ;;
    qemu-arm64)
      set_config CONFIG_TARGET_ROOTFS_EXT4FS n
      set_config CONFIG_TARGET_ROOTFS_SQUASHFS y
      set_config CONFIG_QCOW2_IMAGES y
      set_config CONFIG_VMDK_IMAGES y
      set_config CONFIG_TARGET_IMAGES_GZIP y
      ;;
    n1)
      set_config CONFIG_TARGET_ROOTFS_EXT4FS n
      set_config CONFIG_QCOW2_IMAGES n
      set_config CONFIG_VMDK_IMAGES n
      set_config CONFIG_TARGET_ROOTFS_TARGZ y
      ;;
  esac
fi

# 斐讯 N1 / 盒子 / 开发板 rootfs 补充晶晨宝盒插件
if [ "$TARGET_TYPE" = "n1" ] && [ "$OPENWRT_SERIES" = "24.10" ]; then
  CUSTOM_PACKAGES="$CUSTOM_PACKAGES luci-app-amlogic luci-i18n-amlogic-zh-cn"
fi

# 同步第三方软件包（保留官方 ImageBuilder 原有 packages/ 目录内容）
unpack_third_party() {
  local base_dir="/builder/extra-packages"
  local temp_dir="${base_dir}/temp-unpack"
  local target_dir="/builder/packages"
  local ext="$1"

  rm -rf "$temp_dir"
  mkdir -p "$temp_dir" "$target_dir"

  for run_file in "$base_dir"/*.run; do
    [ -e "$run_file" ] || continue
    echo "🧩 解压 $run_file -> $temp_dir"
    sh "$run_file" --target "$temp_dir" --noexec
  done

  find "$temp_dir" -type f -name "*.${ext}" -exec cp -f {} "$target_dir"/ \;
  find "$base_dir" -mindepth 2 -maxdepth 2 -type f -name "*.${ext}" ! -path "${temp_dir}/*" -exec cp -f {} "$target_dir"/ \;
  echo "✅ 第三方 .${ext} 软件包已复制到 ${target_dir}/"
}

if [ -z "${CUSTOM_PACKAGES// }" ]; then
  echo "⚪️ 未选择任何第三方软件包"
elif [ "$IS_SNAPSHOT" = "yes" ]; then
  echo "⚠️ 当前机型使用 Snapshot 版本，跳过第三方插件集成"
elif [ "$TARGET_ARCH" = "other" ]; then
  echo "⚠️ 当前目标架构非 x86_64/arm64，跳过第三方二进制插件仓库复制，仅保留官方源中可用包"
else
  rm -rf /builder/extra-packages
  mkdir -p /builder/extra-packages

  if [ "$OPENWRT_SERIES" = "25.12" ]; then
    echo "🔄 正在同步第三方 APK 软件仓库..."
    git clone --depth=1 https://github.com/wukongdaily/apk.git /tmp/store-apk-repo
    case "$TARGET_ARCH" in
      x86)       subdir="x86" ;;
      arm64-a53) subdir="arm64-a53" ;;
      *)         subdir="arm64" ;;
    esac
    if [ ! -d "/tmp/store-apk-repo/run/${subdir}" ]; then
      subdir="arm64"
    fi
    cp -r "/tmp/store-apk-repo/run/${subdir}/"* /builder/extra-packages/
    unpack_third_party "apk"
  else
    echo "🔄 正在同步第三方 IPK 软件仓库..."
    git clone --depth=1 https://github.com/wukongdaily/store.git /tmp/store-run-repo
    case "$TARGET_ARCH" in
      x86) subdir="x86" ;;
      *)   subdir="arm64" ;;
    esac
    cp -r "/tmp/store-run-repo/run/${subdir}/"* /builder/extra-packages/
    unpack_third_party "ipk"

    # ARM64 架构在 opkg 下补充通用架构优先级，兼容 aarch64_generic 第三方包
    if [ "$TARGET_ARCH" != "x86" ] && [ -f repositories.conf ]; then
      case "$PROFILE" in
        rpi-3) CPU_ARCH="aarch64_cortex-a53" ;;
        rpi-4) CPU_ARCH="aarch64_cortex-a72" ;;
        rpi-5) CPU_ARCH="aarch64_cortex-a76" ;;
        *)     CPU_ARCH="aarch64_cortex-a53" ;;
      esac
      if ! grep -q "^arch aarch64_generic " repositories.conf; then
        sed -i "1i arch aarch64_generic 10\narch ${CPU_ARCH} 15" repositories.conf
      fi
    fi
  fi
fi

# ============= 叠加 ImmortalWrt 纯用户态扩展源（仅 packages + luci）=============
# 保留官方 OpenWrt 的 core / kmods / base，绝不替换内核与基础系统，仅补充官方源缺失的用户态与 LuCI 插件
add_immortalwrt_userspace_feeds() {
  if [ "$IS_SNAPSHOT" = "yes" ]; then
    echo "ℹ️ Snapshot 版本跳过 ImmortalWrt 扩展源叠加"
    return 0
  fi

  local pkg_arch=""
  if [ -f .config ]; then
    pkg_arch=$(sed -n 's/^CONFIG_TARGET_ARCH_PACKAGES="\([^"]*\)"/\1/p' .config | head -n1)
  fi
  if [ -z "$pkg_arch" ]; then
    echo "⚠️ 未能从 .config 解析目标架构，跳过 ImmortalWrt 扩展源叠加"
    return 0
  fi

  local imm_series imm_fallback imm_latest imm_ver
  case "${OPENWRT_VERSION:-}" in
    23.05.*)
      imm_series="23.05"
      imm_fallback="23.05.4"
      ;;
    *)
      if [ "$OPENWRT_SERIES" = "25.12" ]; then
        imm_series="25.12"
        imm_fallback="25.12.2"
      else
        imm_series="24.10"
        imm_fallback="24.10.7"
      fi
      ;;
  esac

  imm_latest=$(curl -fsSL --max-time 10 "https://downloads.immortalwrt.org/releases/" 2>/dev/null \
    | grep -oE "${imm_series}\.[0-9]+" | sort -Vu | tail -n1 || true)
  imm_ver="${imm_latest:-$imm_fallback}"
  echo "📦 目标架构: ${pkg_arch}，准备叠加 ImmortalWrt ${imm_ver} 用户态扩展源 (packages / luci)"

  mkdir -p /builder/keys
  if [ "$OPENWRT_SERIES" = "25.12" ]; then
    if [ -f /builder/openwrt/keys/immortalwrt-25.12.pem ]; then
      cp -f /builder/openwrt/keys/immortalwrt-25.12.pem /builder/keys/immortalwrt-25.12.pem
    fi
    if [ -f repositories ]; then
      for feed in packages luci; do
        local feed_url="https://downloads.immortalwrt.org/releases/${imm_ver}/packages/${pkg_arch}/${feed}/packages.adb"
        if curl -fsSI --max-time 10 "$feed_url" >/dev/null 2>&1; then
          if ! grep -Fq "$feed_url" repositories; then
            echo "$feed_url" >> repositories
            echo "✅ 已叠加 ImmortalWrt 扩展源: $feed_url"
          fi
        else
          echo "⚠️ 跳过不可达的 ImmortalWrt 扩展源: $feed_url"
        fi
      done
    fi
  else
    for key_file in 3fd9011f340b50dd 682970064b87a917; do
      if [ -f "/builder/openwrt/keys/${key_file}" ]; then
        cp -f "/builder/openwrt/keys/${key_file}" "/builder/keys/${key_file}"
      fi
    done
    if [ -f repositories.conf ]; then
      for feed in packages luci; do
        local feed_url="https://downloads.immortalwrt.org/releases/${imm_ver}/packages/${pkg_arch}/${feed}"
        if curl -fsSI --max-time 10 "${feed_url}/Packages.gz" >/dev/null 2>&1; then
          if ! grep -Fq "src/gz immortalwrt_${feed} " repositories.conf; then
            echo "src/gz immortalwrt_${feed} ${feed_url}" >> repositories.conf
            echo "✅ 已叠加 ImmortalWrt 扩展源: $feed_url"
          fi
        else
          echo "⚠️ 跳过不可达的 ImmortalWrt 扩展源: $feed_url"
        fi
      done
    fi
  fi
}

add_immortalwrt_userspace_feeds

# ============= 官方 OpenWrt 仓库基础包（已剔除 ImmortalWrt 独有包）=============
PACKAGES=""
PACKAGES="$PACKAGES curl luci luci-ssl luci-i18n-base-zh-cn"
PACKAGES="$PACKAGES luci-i18n-firewall-zh-cn"
PACKAGES="$PACKAGES luci-i18n-package-manager-zh-cn"
PACKAGES="$PACKAGES luci-i18n-ttyd-zh-cn"
PACKAGES="$PACKAGES luci-i18n-filemanager-zh-cn"
PACKAGES="$PACKAGES openssh-sftp-server"

# 斐讯 N1 / 盒子基础无线与工具包
if [ "$TARGET_TYPE" = "n1" ]; then
  PACKAGES="$PACKAGES fdisk kmod-brcmfmac wpad-basic-mbedtls iw iwinfo"
  PACKAGES="$PACKAGES perlbase-base perlbase-file perlbase-time perlbase-utf8 perlbase-xsloader"
fi

# Docker 支持（官方 OpenWrt LuCI 源已包含 luci-i18n-dockerman-zh-cn）
if [ "$INCLUDE_DOCKER" = "yes" ]; then
  PACKAGES="$PACKAGES luci-i18n-dockerman-zh-cn"
  echo "Adding package: luci-i18n-dockerman-zh-cn"
fi

# 合并第三方 / 可选插件
if [ "$IS_SNAPSHOT" != "yes" ]; then
  PACKAGES="$PACKAGES $CUSTOM_PACKAGES"
fi

# 过滤依赖 ImmortalWrt 定制内核模块（kmod-*）的插件，避免官方 OpenWrt 内核下编译失败
FILTERED_PACKAGES=""
for pkg in $PACKAGES; do
  case "$pkg" in
    luci-app-turboacc|luci-app-appfilter|luci-i18n-appfilter-zh-cn)
      echo "⚠️ 跳过仅兼容 ImmortalWrt 定制内核的插件: $pkg"
      ;;
    *)
      FILTERED_PACKAGES="$FILTERED_PACKAGES $pkg"
      ;;
  esac
done
PACKAGES="${FILTERED_PACKAGES# }"

# 若选择 OpenClash，按架构下载内核与最新客户端
if echo "$PACKAGES" | grep -q "luci-app-openclash" && [ "$TARGET_ARCH" != "other" ]; then
  echo "✅ 已选择 luci-app-openclash，添加 openclash core"
  mkdir -p "$STAGE_FILES/etc/openclash/core"
  if [ "$TARGET_ARCH" = "x86" ]; then
    META_URL="https://raw.githubusercontent.com/vernesong/OpenClash/core/master/meta/clash-linux-amd64-v1.tar.gz"
  else
    META_URL="https://raw.githubusercontent.com/vernesong/OpenClash/core/master/meta/clash-linux-arm64.tar.gz"
  fi
  wget -qO- "$META_URL" | tar xOvz > "$STAGE_FILES/etc/openclash/core/clash_meta"
  chmod +x "$STAGE_FILES/etc/openclash/core/clash_meta"
  wget -q https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geoip.dat -O "$STAGE_FILES/etc/openclash/GeoIP.dat"
  wget -q https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geosite.dat -O "$STAGE_FILES/etc/openclash/GeoSite.dat"
  URL=$(curl -fsSL https://api.github.com/repos/vernesong/OpenClash/releases/latest \
    | grep "browser_download_url.*${PKG_EXT}" \
    | head -n1 \
    | cut -d '"' -f 4 || true)
  if [ -n "$URL" ]; then
    echo "OpenClash latest ${PKG_EXT}: $URL"
    wget -q "$URL" -P /builder/packages/
  fi
fi

# 若选择 SSR Plus+，按架构下载 mihomo 内核
if echo "$PACKAGES" | grep -q "luci-app-ssr-plus" && [ "$TARGET_ARCH" != "other" ]; then
  echo "✅ 已选择 luci-app-ssr-plus，添加 mihomo core"
  mkdir -p "$STAGE_FILES/usr/bin"
  if [ "$TARGET_ARCH" = "x86" ]; then
    MIHOMO_URL="https://github.com/MetaCubeX/mihomo/releases/download/v1.19.24/mihomo-linux-amd64-compatible-v1.19.24.gz"
  else
    MIHOMO_URL="https://github.com/MetaCubeX/mihomo/releases/download/v1.19.24/mihomo-linux-arm64-v1.19.24.gz"
  fi
  wget -qO- "$MIHOMO_URL" | gzip -dc > "$STAGE_FILES/usr/bin/mihomo"
  chmod +x "$STAGE_FILES/usr/bin/mihomo"
  echo "✅ 已下载 mihomo core"
fi

# 若选择 randmac，下载全架构通用包（支持所有平台架构）
if echo "$PACKAGES" | grep -Eq '(^|[[:space:]])(luci-app-randmac|randmac)([[:space:]]|$)'; then
  bash /builder/shell/fetch-randmac.sh "$PKG_EXT" /builder/packages
fi

echo "$(date '+%Y-%m-%d %H:%M:%S') - Building OpenWrt image with the following packages:"
echo "$PACKAGES"

if [ -n "${ROOTFS_PARTSIZE:-}" ]; then
  make image PROFILE="$PROFILE" PACKAGES="$PACKAGES" FILES="$STAGE_FILES" ROOTFS_PARTSIZE="$ROOTFS_PARTSIZE"
else
  make image PROFILE="$PROFILE" PACKAGES="$PACKAGES" FILES="$STAGE_FILES"
fi

echo "$(date '+%Y-%m-%d %H:%M:%S') - OpenWrt build completed successfully."
