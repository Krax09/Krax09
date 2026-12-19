#!/usr/bin/env bash
# Возвращает пакеты: ./restore.sh removed-XXXX.txt  или  ./restore.sh com.miui.notes
set -u
for arg in "$@"; do
  if [ -f "$arg" ]; then pkgs=$(cat "$arg"); else pkgs="$arg"; fi
  for pkg in $pkgs; do
    echo "$pkg: $(adb shell cmd package install-existing "$pkg" 2>&1 | tr -d '\r')"
  done
done
