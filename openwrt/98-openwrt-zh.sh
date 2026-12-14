#!/bin/sh
# OpenWrt 首次启动默认中文化与时区配置
uci set luci.main.lang='zh_cn'
uci commit luci

uci set system.@system[0].zonename='Asia/Shanghai'
uci set system.@system[0].timezone='CST-8'
uci commit system

exit 0
