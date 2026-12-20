#!/usr/bin/env bash
# Сборка APK «Вельмора» без Gradle: aapt2 + javac + dx + zipalign + apksigner.
# Нужны пакеты Ubuntu/Debian: android-sdk-platform-23 android-sdk-build-tools aapt apksigner zipalign
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK=/usr/lib/android-sdk
ANDROID_JAR="$SDK/platforms/android-23/android.jar"
BT="$SDK/build-tools/debian"
BUILD="$ROOT/build"
OUT="$ROOT/dist/velmora.apk"
KEYSTORE="${VELMORA_KEYSTORE:-$ROOT/build-keys/velmora-debug.jks}"

rm -rf "$BUILD"
mkdir -p "$BUILD"/{res,gen,classes,apk/assets} "$ROOT/dist" "$(dirname "$KEYSTORE")"

# 1) иконка
mkdir -p "$BUILD/resdir/drawable" "$BUILD/resdir/values"
cp "$ROOT/android/res/values/"*.xml "$BUILD/resdir/values/"
python3 "$ROOT/tools/make_icon.py" "$BUILD/resdir/drawable/ic_launcher.png" 192

# 2) ресурсы
aapt2 compile --dir "$BUILD/resdir" -o "$BUILD/res/compiled.zip"
aapt2 link -o "$BUILD/base.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$ROOT/android/AndroidManifest.xml" \
  --java "$BUILD/gen" \
  --min-sdk-version 21 --target-sdk-version 33 \
  --version-code 1 --version-name 1.0.0 \
  -0 js -0 html -0 css \
  "$BUILD/res/compiled.zip"

# 3) Java
find "$ROOT/android/src" "$BUILD/gen" -name '*.java' > "$BUILD/sources.txt"
javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 \
  -bootclasspath "$ANDROID_JAR" -d "$BUILD/classes" @"$BUILD/sources.txt"

# 4) DEX
"$BT/dx" --dex --min-sdk-version=21 --output="$BUILD/apk/classes.dex" "$BUILD/classes"

# 5) ассеты игры
cp -r "$ROOT/www" "$BUILD/apk/assets/www"

# 6) упаковка
cp "$BUILD/base.apk" "$BUILD/unaligned.apk"
( cd "$BUILD/apk" && zip -q -r "$BUILD/unaligned.apk" classes.dex assets )
zipalign -f -p 4 "$BUILD/unaligned.apk" "$BUILD/aligned.apk"

# 7) подпись (отладочный ключ создаётся один раз)
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -storepass velmora -keypass velmora \
    -alias velmora -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Velmora Debug, O=Velmora, C=RU" >/dev/null 2>&1
fi
apksigner sign --ks "$KEYSTORE" --ks-pass pass:velmora --key-pass pass:velmora \
  --ks-key-alias velmora --min-sdk-version 21 --out "$OUT" "$BUILD/aligned.apk"
apksigner verify --min-sdk-version 21 "$OUT"
rm -f "$OUT.idsig"
echo "APK готов: $OUT ($(du -h "$OUT" | cut -f1))"
