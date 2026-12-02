#!/usr/bin/env bash
set -euo pipefail

service="mall-backend.service"
action="${1:-start}"

case "$action" in
  start|stop|restart|status|logs) ;;
  help|-h|--help)
    echo "用法：bash start.sh [start|stop|restart|status|logs]"
    echo "不传参数时启动后台；服务需已安装为 mall-backend.service。"
    exit 0
    ;;
  *) echo "不支持的操作：$action" >&2; exit 1 ;;
esac

if ! command -v systemctl >/dev/null 2>&1; then
  echo "此脚本用于 Ubuntu 等使用 systemd 的服务器，请在部署服务器运行。" >&2
  exit 1
fi

if [[ "$EUID" -ne 0 ]]; then
  exec sudo bash "$0" "$action"
fi

if [[ "$(systemctl show "$service" --property=LoadState --value)" != "loaded" ]]; then
  echo "未找到已加载的 $service，请先安装服务并执行 systemctl daemon-reload。" >&2
  exit 1
fi

case "$action" in
  logs) exec journalctl -u "$service" -n 50 -f ;;
  status) exec systemctl status "$service" --no-pager ;;
  start|restart)
    systemctl reset-failed "$service"
    if ! systemctl "$action" "$service"; then
      journalctl -u "$service" -n 30 --no-pager
      exit 1
    fi
    systemctl status "$service" --no-pager
    ;;
  stop) systemctl stop "$service"; echo "后台已停止。" ;;
esac
