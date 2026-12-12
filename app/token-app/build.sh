#!/usr/bin/env bash
# 构建「餐厅令牌助手」APK（不依赖 Gradle，直接用 SDK 里的 aapt2/d8/apksigner）
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"
BT="$SDK/build-tools/36.0.0"
ANDROID_JAR="$SDK/platforms/android-34/android.jar"
JAVA_HOME="${JAVA_HOME:-C:/Program Files/Java/jdk-21.0.12}"
if [ ! -x "$JAVA_HOME/bin/javac.exe" ]; then
  JAVA_HOME="C:/Program Files/Java/jdk-21.0.12"
fi
JAVAC="$JAVA_HOME/bin/javac.exe"
KEYTOOL="$JAVA_HOME/bin/keytool.exe"

[ -x "$BT/aapt2.exe" ] || { echo "找不到 aapt2: $BT/aapt2.exe"; exit 1; }
[ -f "$ANDROID_JAR" ] || { echo "找不到 android.jar: $ANDROID_JAR"; exit 1; }
[ -x "$JAVAC" ] || { echo "找不到 javac: $JAVAC"; exit 1; }

BUILD="$HERE/build"
rm -rf "$BUILD"
mkdir -p "$BUILD/classes" "$BUILD/dex"

# Windows 侧工具需要 C:/ 形式路径
W_HERE="$(cygpath -m "$HERE")"
W_BUILD="$(cygpath -m "$BUILD")"
W_JAR="$(cygpath -m "$ANDROID_JAR")"

echo "[1/6] aapt2 link"
"$BT/aapt2.exe" link \
  -o "$W_BUILD/app-unsigned.apk" \
  -I "$W_JAR" \
  --manifest "$W_HERE/AndroidManifest.xml" \
  --min-sdk-version 21 \
  --target-sdk-version 34 \
  --version-code 1 --version-name 1.0

echo "[2/6] javac"
find "$HERE/src" -name '*.java' | while read -r f; do cygpath -m "$f"; done > "$BUILD/sources.txt"
"$JAVAC" -encoding UTF-8 -source 1.8 -target 1.8 -nowarn -Xlint:-options \
  -bootclasspath "$W_JAR" \
  -d "$W_BUILD/classes" @"$(cygpath -m "$BUILD/sources.txt")"

echo "[3/6] d8"
find "$BUILD/classes" -name '*.class' | while read -r f; do cygpath -m "$f"; done > "$BUILD/classes.txt"
"$BT/d8.bat" --lib "$W_JAR" --min-api 21 --output "$W_BUILD/dex" @"$(cygpath -m "$BUILD/classes.txt")"

echo "[4/6] 打包 classes.dex"
python - "$BUILD/app-unsigned.apk" "$BUILD/dex/classes.dex" <<'PY'
import sys, zipfile
apk, dex = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(apk, 'a', zipfile.ZIP_DEFLATED) as z:
    z.write(dex, 'classes.dex')
print('  classes.dex 已写入')
PY

echo "[5/6] zipalign"
"$BT/zipalign.exe" -f -p 4 "$W_BUILD/app-unsigned.apk" "$W_BUILD/app-aligned.apk"

echo "[6/6] 签名"
KS="$BUILD/debug.keystore"
if [ ! -f "$KS" ]; then
  "$KEYTOOL" -genkeypair -keystore "$(cygpath -m "$KS")" -alias androiddebugkey \
    -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
"$BT/apksigner.bat" sign --ks "$(cygpath -m "$KS")" --ks-pass pass:android --key-pass pass:android \
  --out "$W_HERE/token-helper.apk" "$W_BUILD/app-aligned.apk"

"$BT/apksigner.bat" verify --print-certs "$W_HERE/token-helper.apk" | head -5
ls -lh "$HERE/token-helper.apk"
echo "构建完成：$HERE/token-helper.apk"
