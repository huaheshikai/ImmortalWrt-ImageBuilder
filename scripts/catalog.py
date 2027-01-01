"""Shared, non-executing parser for the repository's package selections."""
import hashlib
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = {'24.10': 'shell/custom-packages.sh', '25.12': 'shell/apk-custom-packages.sh'}
DISPLAY_NAMES = {'quickstart': '首页与网络向导', 'run': 'Run 安装器', 'randmac': '随机 MAC', 'carbon': 'Carbon 主题', 'quickfile': 'Quickfile 文件管理', 'aurora-config': '极光主题配置', 'aurora': '极光主题', 'partexp': '分区扩容', 'bandix': 'Bandix 流量监控', 'ssr-plus': 'SSR Plus+', 'passwall': 'PassWall', 'passwall2': 'PassWall 2', 'openclash': 'OpenClash', 'clashoo': 'Clashoo', 'nikki': 'Nikki', 'lucky': 'Lucky 大吉', 'taskplan': '任务计划', 'mosdns': 'MosDNS', 'ttyd': '网页终端', 'filemanager': '文件管理', 'diskman': '磁盘管理', 'wol': '网络唤醒', 'timewol': '定时唤醒', 'commands': '自定义命令', 'openlist': 'OpenList 网盘聚合', 'rtp2httpd': 'IPTV 流媒体转发', 'adguardhome': 'AdGuard Home', 'uninstall': '高级卸载', 'advancedplus': '进阶设置', 'watchdog': '系统看门狗', 'turboacc': 'Turbo ACC 网络加速', 'appfilter': '应用过滤', 'unishare': '统一文件共享'}
FALLBACK_MODELS = ['cmcc_rax3000m-emmc-ubootmod', 'cmcc_rax3000m-nand-ubootmod', 'cmcc_a10', 'abt_asr3000-ubootmod', 'imou_lc-hx3001-ubootmod', 'jcg_q30', 'jcg_q30-ubootmod', 'xiaomi_mi-router-wr30u-112m-nmbm', 'cetron_ct3003-stock', 'xiaomi_redmi-router-ax6000', 'qihoo_360t7-ubootmod']

def packages(version):
    result = {}
    note = []
    for line in (ROOT / SOURCES[version]).read_text().splitlines():
        match = re.fullmatch(r'(#?)CUSTOM_PACKAGES="\$CUSTOM_PACKAGES ([^"\n]+)"\s*', line)
        if match:
            tokens = match[2].split()
            if not all(re.fullmatch(r'-?[a-zA-Z0-9][a-zA-Z0-9+_.-]*', token) for token in tokens):
                raise ValueError('Invalid package expression')
            key = hashlib.sha256(' '.join(tokens).encode()).hexdigest()[:16]
            primary = next((p for p in tokens if p.startswith(('luci-app-', 'luci-i18n-', 'luci-theme-', 'luci-proto-'))), tokens[0])
            category = '系统工具'
            for cat, names in [('代理与 VPN', 'passwall ssr clash nikki momo dae proxy vpn wireguard tailscale'), ('网络服务', 'ddns frp zerotier mwan upnp mosdns smartdns rtp iptv randmac'), ('文件与存储', 'file samba disk mount transmission aria qbittorrent openlist share'), ('主题与界面', 'theme aurora argon quickstart')]:
                if any(word in primary for word in names.split()):
                    category = cat
                    break
            short_name = re.sub(r'^luci-(app|i18n|theme|proto)-', '', primary).removesuffix('-zh-cn')
            item = {'displayName': DISPLAY_NAMES.get(short_name, short_name), 'id': key, 'name': primary, 'description': '；'.join(note[-3:]), 'packages': tokens, 'default': not bool(match[1]), 'category': category}
            if key in result:
                result[key]['default'] |= item['default']
            else:
                result[key] = item
            note = []
        elif line.startswith('#'):
            comment = line.lstrip('# ').strip()
            if comment and '各位注意' not in comment and '===' not in comment:
                note.append(comment)
        else:
            note = []
    return list(result.values())

def validate_selection(items, selection):
    if not isinstance(selection, list) or any(not isinstance(x, str) for x in selection):
        raise ValueError('选择必须是插件标识数组')
    by_id = {p['id']: p for p in items}
    if any(x not in by_id for x in selection):
        raise ValueError('选择包含未知插件，请刷新页面')
    tokens = list(dict.fromkeys(t for x in dict.fromkeys(selection) for t in by_id[x]['packages']))
    for a, b in [('luci-app-run', 'luci-app-quickfile'), ('luci-app-clashoo', 'luci-i18n-nikki-zh-cn')]:
        if a in tokens and b in tokens:
            raise ValueError(f'{a} 与 {b} 冲突')
    return tokens
