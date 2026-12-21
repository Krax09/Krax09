#!/usr/bin/env bash
# Сборка APK «Вельмора» без Gradle: aapt2 → javac → dx → zip → zipalign → apksigner.
# Пакеты Debian/Ubuntu: android-sdk-platform-23 android-sdk-build-tools aapt apksigner zipalign
#                       default-jdk-headless zip unzip python3-pil
#
# Переменные окружения (все необязательные):
#   VELMORA_VERSION_NAME  versionName; по умолчанию V.VERSION из www/js/core.js
#   VELMORA_VERSION_CODE  versionCode; по умолчанию из versionName: X.Y.Z → X*10000 + Y*100 + Z
#   VELMORA_KEYSTORE      постоянный ключ подписи (.jks/.keystore). Без него — отладочный ключ
#                         build-keys/velmora-debug.jks, который создаётся заново в каждом новом окружении
#   VELMORA_KS_PASS       пароль хранилища ключей (обязателен вместе с VELMORA_KEYSTORE)
#   VELMORA_KEY_ALIAS     псевдоним ключа (по умолчанию velmora)
#   VELMORA_KEY_PASS      пароль самого ключа (по умолчанию равен VELMORA_KS_PASS)
#   VELMORA_OUT           куда положить APK (по умолчанию dist/velmora.apk)
#   VELMORA_DEBUG=1       debuggable-сборка: WebView можно отлаживать через chrome://inspect
#   ANDROID_SDK           корень SDK (по умолчанию /usr/lib/android-sdk)
#
# Постоянный ключ создаётся один раз так (файл ключа не коммитить):
#   keytool -genkeypair -keystore ~/velmora-release.jks -alias velmora -keyalg RSA -keysize 2048 \
#     -validity 10000 -dname "CN=Velmora, O=Velmora, C=RU"
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${ANDROID_SDK:-/usr/lib/android-sdk}"
ANDROID_JAR="$SDK/platforms/android-23/android.jar"
BUILD="$ROOT/build"
OUT="${VELMORA_OUT:-$ROOT/dist/velmora.apk}"
MIN_SDK=21
TARGET_SDK=33
APT_HINT="sudo apt-get install -y android-sdk-platform-23 android-sdk-build-tools aapt apksigner zipalign default-jdk-headless zip unzip python3-pil"

STEP="подготовка"
die() {
  echo "ОШИБКА: $*" >&2
  exit 1
}
on_error() {
  local code=$?
  echo "" >&2
  echo "ОШИБКА: сборка остановилась на шаге «$STEP» (код $code). Подробности — в выводе выше." >&2
  exit "$code"
}
trap on_error ERR

# ───────────── 0) инструменты ─────────────
DX="$SDK/build-tools/debian/dx"
[ -x "$DX" ] || DX="$(command -v dx || command -v dalvik-exchange || true)"

missing=()
need_cmd() { command -v "$1" >/dev/null 2>&1 || missing+=("$1 (пакет $2)"); }
need_cmd aapt2 aapt
need_cmd javac default-jdk-headless
need_cmd keytool default-jdk-headless
need_cmd zipalign zipalign
need_cmd apksigner apksigner
need_cmd zip zip
need_cmd unzip unzip
need_cmd python3 python3
[ -n "$DX" ] && [ -x "$DX" ] || missing+=("dx (пакет android-sdk-build-tools / dalvik-exchange)")
[ -f "$ANDROID_JAR" ] || missing+=("$ANDROID_JAR (пакет android-sdk-platform-23)")
if command -v python3 >/dev/null 2>&1 && ! python3 -c 'import PIL' >/dev/null 2>&1; then
  missing+=("модуль Python PIL (пакет python3-pil)")
fi
if [ ${#missing[@]} -gt 0 ]; then
  echo "ОШИБКА: для сборки не хватает инструментов:" >&2
  for m in "${missing[@]}"; do echo "  - $m" >&2; done
  echo "Установите их одной командой:" >&2
  echo "  $APT_HINT" >&2
  exit 1
fi

# ───────────── версия ─────────────
STEP="версия"
CORE_JS="$ROOT/www/js/core.js"
VERSION_NAME="${VELMORA_VERSION_NAME:-}"
if [ -z "$VERSION_NAME" ]; then
  [ -f "$CORE_JS" ] || die "не найден $CORE_JS, задайте версию явно: VELMORA_VERSION_NAME=1.2.3"
  VERSION_NAME="$(sed -n "s/.*V\.VERSION *= *['\"]\([^'\"]*\)['\"].*/\1/p" "$CORE_JS" | head -n 1)"
  [ -n "$VERSION_NAME" ] || die "в $CORE_JS нет строки V.VERSION = 'X.Y.Z'; задайте VELMORA_VERSION_NAME"
fi
VERSION_CODE="${VELMORA_VERSION_CODE:-}"
if [ -z "$VERSION_CODE" ]; then
  # 1.4.2 → 10402; суффиксы вроде -beta отбрасываются
  if [[ "$VERSION_NAME" =~ ^([0-9]+)(\.([0-9]+))?(\.([0-9]+))? ]]; then
    v_major=${BASH_REMATCH[1]}; v_minor=${BASH_REMATCH[3]:-0}; v_patch=${BASH_REMATCH[5]:-0}
    if [ $((10#$v_minor)) -gt 99 ] || [ $((10#$v_patch)) -gt 99 ]; then
      die "versionName $VERSION_NAME: минор и патч должны быть меньше 100, иначе задайте VELMORA_VERSION_CODE"
    fi
    VERSION_CODE=$((10#$v_major * 10000 + 10#$v_minor * 100 + 10#$v_patch))
  else
    die "versionName «$VERSION_NAME» не похож на X.Y.Z; задайте VELMORA_VERSION_CODE"
  fi
fi
[[ "$VERSION_CODE" =~ ^[0-9]+$ ]] && [ "$VERSION_CODE" -ge 1 ] && [ "$VERSION_CODE" -le 2100000000 ] \
  || die "versionCode должен быть целым числом от 1 до 2100000000, сейчас: $VERSION_CODE"
echo "Вельмора $VERSION_NAME (versionCode $VERSION_CODE)"

# ───────────── ключ подписи ─────────────
STEP="ключ подписи"
if [ -n "${VELMORA_KEYSTORE:-}" ]; then
  KEYSTORE="$VELMORA_KEYSTORE"
  [ -f "$KEYSTORE" ] || die "файл ключа VELMORA_KEYSTORE=$KEYSTORE не найден. Создайте его командой из шапки скрипта"
  [ -n "${VELMORA_KS_PASS:-}" ] || die "для ключа $KEYSTORE задайте пароль: VELMORA_KS_PASS=..."
  KS_PASS="$VELMORA_KS_PASS"
  KEY_ALIAS="${VELMORA_KEY_ALIAS:-velmora}"
  DEBUG_KEY=0
else
  KEYSTORE="$ROOT/build-keys/velmora-debug.jks"
  KS_PASS="${VELMORA_KS_PASS:-velmora}"
  KEY_ALIAS="${VELMORA_KEY_ALIAS:-velmora}"
  DEBUG_KEY=1
fi
KEY_PASS="${VELMORA_KEY_PASS:-$KS_PASS}"
# пароли передаём через окружение, а не аргументами: так их не видно в списке процессов
export VELMORA__KS_PASS="$KS_PASS" VELMORA__KEY_PASS="$KEY_PASS"
if [ "$DEBUG_KEY" = 1 ] && [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  echo "Создаю отладочный ключ $KEYSTORE"
  keytool -genkeypair -keystore "$KEYSTORE" \
    -storepass:env VELMORA__KS_PASS -keypass:env VELMORA__KEY_PASS \
    -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Velmora Debug, O=Velmora, C=RU" >/dev/null 2>&1 \
    || die "keytool не смог создать отладочный ключ $KEYSTORE"
fi
keytool -list -keystore "$KEYSTORE" -storepass:env VELMORA__KS_PASS -alias "$KEY_ALIAS" >/dev/null 2>&1 \
  || die "в $KEYSTORE нет ключа «$KEY_ALIAS» или пароль VELMORA_KS_PASS неверен"

# ───────────── 1) ресурсы и иконки ─────────────
STEP="иконки"
rm -rf "$BUILD"
mkdir -p "$BUILD"/{resdir,res,gen,classes,stubs,apk/assets} "$(dirname "$OUT")"
cp -r "$ROOT/android/res/." "$BUILD/resdir/"
python3 "$ROOT/tools/make_icon.py" --res "$BUILD/resdir"

# ───────────── 2) aapt2: ресурсы и манифест ─────────────
STEP="aapt2"
aapt2 compile --dir "$BUILD/resdir" -o "$BUILD/res/compiled.zip"
LINK_DEBUG=()
[ "${VELMORA_DEBUG:-0}" = 1 ] && LINK_DEBUG=(--debug-mode)
aapt2 link -o "$BUILD/base.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$ROOT/android/AndroidManifest.xml" \
  --java "$BUILD/gen" \
  --min-sdk-version "$MIN_SDK" --target-sdk-version "$TARGET_SDK" \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" --replace-version \
  ${LINK_DEBUG[@]+"${LINK_DEBUG[@]}"} \
  "$BUILD/res/compiled.zip"

# ───────────── 3) javac ─────────────
# Заглушки новых API (android/stubs) нужны только компилятору и в APK не попадают.
STEP="javac"
JAVAC=(javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 -bootclasspath "$ANDROID_JAR")
find "$ROOT/android/stubs" -name '*.java' > "$BUILD/stubs.txt"
"${JAVAC[@]}" -d "$BUILD/stubs" @"$BUILD/stubs.txt"
find "$ROOT/android/src" "$BUILD/gen" -name '*.java' > "$BUILD/sources.txt"
"${JAVAC[@]}" -classpath "$BUILD/stubs" -d "$BUILD/classes" @"$BUILD/sources.txt"

# ───────────── 4) dx ─────────────
STEP="dx"
"$DX" --dex --min-sdk-version="$MIN_SDK" --output="$BUILD/apk/classes.dex" "$BUILD/classes"

# ───────────── 5) ассеты игры ─────────────
STEP="ассеты"
cp -r "$ROOT/www" "$BUILD/apk/assets/www"

# ───────────── 6) упаковка ─────────────
STEP="zip"
cp "$BUILD/base.apk" "$BUILD/unaligned.apk"
( cd "$BUILD/apk" && zip -q -r -X -D "$BUILD/unaligned.apk" classes.dex assets )
STEP="zipalign"
zipalign -f -p 4 "$BUILD/unaligned.apk" "$BUILD/aligned.apk"

# ───────────── 7) подпись ─────────────
STEP="apksigner"
apksigner sign --ks "$KEYSTORE" --ks-pass env:VELMORA__KS_PASS --key-pass env:VELMORA__KEY_PASS \
  --ks-key-alias "$KEY_ALIAS" --min-sdk-version "$MIN_SDK" --out "$OUT" "$BUILD/aligned.apk"
rm -f "$OUT.idsig"
apksigner verify --min-sdk-version "$MIN_SDK" "$OUT"

# ───────────── 8) проверка содержимого ─────────────
STEP="проверка APK"
( cd "$ROOT/www" && find . -type f | sed 's|^\./|assets/www/|' | LC_ALL=C sort ) > "$BUILD/expected.txt"
unzip -Z1 "$OUT" > "$BUILD/apk-files.txt"
{ grep '^assets/www/' "$BUILD/apk-files.txt" || true; } | LC_ALL=C sort > "$BUILD/packed.txt"
if ! diff -q "$BUILD/expected.txt" "$BUILD/packed.txt" >/dev/null; then
  echo "Не совпадает список файлов www и APK:" >&2
  diff "$BUILD/expected.txt" "$BUILD/packed.txt" >&2 || true
  die "в APK попали не все файлы игры"
fi
for f in classes.dex AndroidManifest.xml resources.arsc assets/www/index.html; do
  grep -qx "$f" "$BUILD/apk-files.txt" || die "в APK нет $f"
done

trap - ERR
echo "APK готов: $OUT ($(du -h "$OUT" | cut -f1)), версия $VERSION_NAME ($VERSION_CODE), файлов игры: $(wc -l < "$BUILD/packed.txt")"
if [ "$DEBUG_KEY" = 1 ]; then
  echo "Подпись: отладочный ключ $KEYSTORE. Чтобы обновлять игру без переустановки, задайте VELMORA_KEYSTORE."
else
  echo "Подпись: $KEYSTORE (псевдоним $KEY_ALIAS)"
fi
