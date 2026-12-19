#!/usr/bin/env bash
# Строгий минималистичный вид: тёмная тема, быстрые анимации, без лишних подсказок.
set -u
adb shell cmd uimode night yes                                   # тёмная тема
adb shell settings put global window_animation_scale 0.5         # анимации ×0.5
adb shell settings put global transition_animation_scale 0.5
adb shell settings put global animator_duration_scale 0.5
adb shell settings put secure show_note_about_notification_hiding 0
adb shell settings put system status_bar_show_network_speed 0    # без скорости сети
adb shell settings put system status_bar_show_carrier 0 2>/dev/null
adb shell settings put secure lock_screen_show_silent_notifications 0
adb shell settings put global personalized_ad_enabled 0          # персональная реклама
adb shell settings put global passport_ad_status OFF 2>/dev/null
echo "Стиль применён. Шрифт MiSans и иконки задайте в «Темах»: монохромные, без подписей."
