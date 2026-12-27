#!/bin/bash
set -e
cd "$(dirname "$0")"
export JAVA_HOME=$HOME/workspace/jdk17
export PATH=$JAVA_HOME/bin:$PATH
BT=$HOME/workspace/android-sdk/build-tools/34.0.0
PLATFORM=$HOME/workspace/android-sdk/platforms/android-34/android.jar
rm -rf build/classes build/dex build/gen
mkdir -p build/gen build/classes build/dex
$BT/aapt2 compile --dir res -o build/res.zip
$BT/aapt2 link -o build/app-unsigned.apk -I $PLATFORM --manifest AndroidManifest.xml \
  --java build/gen --min-sdk-version 26 --target-sdk-version 34 build/res.zip
$JAVA_HOME/bin/javac -encoding UTF-8 -source 8 -target 8 -nowarn -bootclasspath $PLATFORM \
  -d build/classes $(find src build/gen -name '*.java')
$JAVA_HOME/bin/java -cp $HOME/workspace/android-sdk/cmdline-tools/latest/lib/r8.jar \
  com.android.tools.r8.D8 --min-api 26 --lib $PLATFORM --output build/dex \
  $(find build/classes -name '*.class')
(cd build/dex && zip -q ../app-unsigned.apk classes.dex)
$BT/zipalign -f -p 4 build/app-unsigned.apk build/app-aligned.apk
$BT/apksigner sign --ks build/debug.keystore --ks-pass pass:android \
  --key-pass pass:android --out ../openbar-egx.apk build/app-aligned.apk
$BT/apksigner verify --print-certs ../openbar-egx.apk | head -3
$BT/aapt2 dump badging ../openbar-egx.apk | head -3
ls -la ../openbar-egx.apk
