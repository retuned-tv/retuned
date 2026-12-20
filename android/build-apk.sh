#!/usr/bin/env bash
# Builds the TV web UI, bundles it into the app (assets/web), then builds the APK.
# Usage: ./build-apk.sh http://<hub-ip>:4600 [room]     (needs Node 20+, JDK 17+ and the Android SDK; ./gradlew fetches Gradle)
set -euo pipefail
cd "$(dirname "$0")"
HUB="${1:-http://192.168.1.10:4600}"; ROOM="${2:-living}"
(cd ../hub/web && npm ci && npm run build)
rm -rf app/src/main/assets/web && mkdir -p app/src/main/assets && cp -r ../hub/web/dist app/src/main/assets/web
./gradlew assembleRelease -q -PhubUrl="$HUB" -Proom="$ROOM"
ls -la app/build/outputs/apk/release/
