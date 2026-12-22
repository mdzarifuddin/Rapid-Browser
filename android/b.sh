#!/bin/sh
# Builds with the Java and SDK that came with Android Studio, and prints only what matters.
cd "$(dirname "$0")"; export JAVA_HOME="/c/Program Files/Android/Android Studio/jbr" ANDROID_HOME="$LOCALAPPDATA/Android/sdk"
./gradlew "${@:-:app:assembleDebug}" --console=plain -q > "$LOCALAPPDATA/RapidAndroidBuild/log.txt" 2>&1; c=$?
grep -E "^e: |went wrong|issues were|requires|license|^> |error:" -A2 "$LOCALAPPDATA/RapidAndroidBuild/log.txt" | sed 's#file:///.*/browser/##' | grep -vE "^--|Run with|Get more" | cut -c1-260 | head -100; echo "exit $c"
