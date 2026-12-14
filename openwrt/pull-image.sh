#!/bin/bash
set -euo pipefail

# 用法: bash openwrt/pull-image.sh <target-prefix> <version>
# 示例: bash openwrt/pull-image.sh x86-64 25.12.2
# 拉取成功后向 $GITHUB_ENV 写入 OPENWRT_IMAGE=<resolved-image>

TARGET_PREFIX="${1:?Missing target prefix}"
VERSION="${2:?Missing OpenWrt version}"

candidates=()
if [[ "${VERSION,,}" == "snapshot" ]]; then
  candidates=(
    "ghcr.io/openwrt/imagebuilder:${TARGET_PREFIX}-SNAPSHOT"
    "openwrt/imagebuilder:${TARGET_PREFIX}-SNAPSHOT"
    "ghcr.io/openwrt/imagebuilder:${TARGET_PREFIX}-master"
    "openwrt/imagebuilder:${TARGET_PREFIX}-master"
  )
else
  VER_NO_V="${VERSION#v}"
  candidates=(
    "ghcr.io/openwrt/imagebuilder:${TARGET_PREFIX}-v${VER_NO_V}"
    "openwrt/imagebuilder:${TARGET_PREFIX}-v${VER_NO_V}"
    "ghcr.io/openwrt/imagebuilder:${TARGET_PREFIX}-${VER_NO_V}"
    "openwrt/imagebuilder:${TARGET_PREFIX}-${VER_NO_V}"
    "ghcr.io/openwrt/imagebuilder:${TARGET_PREFIX}-openwrt-${VER_NO_V}"
    "openwrt/imagebuilder:${TARGET_PREFIX}-openwrt-${VER_NO_V}"
  )
fi

for image in "${candidates[@]}"; do
  echo "🔍 尝试拉取官方 OpenWrt 镜像: $image"
  if docker pull "$image"; then
    echo "✅ 成功拉取镜像: $image"
    if [[ -n "${GITHUB_ENV:-}" ]]; then
      echo "OPENWRT_IMAGE=$image" >> "$GITHUB_ENV"
    fi
    exit 0
  fi
done

echo "❌ 未能拉取任何匹配的 OpenWrt ImageBuilder 镜像 (${TARGET_PREFIX} / ${VERSION})" >&2
exit 1
