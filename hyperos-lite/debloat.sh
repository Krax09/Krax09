#!/usr/bin/env bash
# HyperOS Lite — очистка без root через ADB.
# Удаление идёт только для текущего пользователя (--user 0): системный раздел не меняется,
# всё возвращается через restore.sh или сбросом настроек.
set -u
cd "$(dirname "$0")"
command -v adb >/dev/null || { echo "Нет adb. Установите Android Platform Tools."; exit 1; }
adb get-state >/dev/null 2>&1 || { echo "Телефон не найден. Включите «Отладку по USB» и подтвердите запрос на телефоне."; exit 1; }

LISTS=("$@"); [ ${#LISTS[@]} -eq 0 ] && LISTS=(lists/1-ads.txt lists/2-widgets.txt lists/3-apps.txt)
INSTALLED=$(adb shell pm list packages | sed 's/^package://' | tr -d '\r')
LOG="removed-$(date +%Y%m%d-%H%M%S).txt"

for list in "${LISTS[@]}"; do
  echo "== $list"
  sed 's/#.*//' "$list" | awk 'NF{print $1}' | while read -r pkg; do
    if grep -qxF "$pkg" <<<"$INSTALLED"; then
      out=$(adb shell pm uninstall -k --user 0 "$pkg" 2>&1 | tr -d '\r')
      echo "  $pkg: $out"
      [ "$out" = "Success" ] && echo "$pkg" >> "$LOG"
    fi
  done
done
echo "Готово. Удалённое записано в $LOG (для restore.sh)."
