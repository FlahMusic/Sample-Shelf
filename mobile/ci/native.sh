#!/bin/bash
# makes the native project (they're not kept in git): bash ci/native.sh android|ios
set -e
cd "$(dirname "$0")/.."
npx cap add "$1"
V=$(node -p "require('../package.json').version")
N=$(node -p "require('../package.json').version.split('.').reduce((a,b)=>a*100+ +b,0)")
if [ "$1" = android ]; then
  R=android/app/src/main/res
  for s in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
    d=$R/mipmap-${s%%:*}; p=${s##*:}
    convert ../build/icon.png -resize ${p}x${p} $d/ic_launcher.png
    cp $d/ic_launcher.png $d/ic_launcher_round.png
    convert ../build/icon.png -resize $((p*9/4))x$((p*9/4)) $d/ic_launcher_foreground.png
  done
  sed -i "s/versionCode 1\b/versionCode $N/; s/versionName \"1.0\"/versionName \"$V\"/; s/versionCode = 1\b/versionCode = $N/; s/versionName = \"1.0\"/versionName = \"$V\"/" android/app/build.gradle
else
  I=ios/App/App/Assets.xcassets/AppIcon.appiconset
  # the app store wants it without see-through parts, a jpeg trip drops those
  sips -s format jpeg ../build/icon.png --out /tmp/icon.jpg > /dev/null
  for f in $I/*.png; do sips -s format png /tmp/icon.jpg --out "$f" > /dev/null; done
  sed -i '' "s/MARKETING_VERSION = 1.0;/MARKETING_VERSION = $V;/; s/CURRENT_PROJECT_VERSION = 1;/CURRENT_PROJECT_VERSION = $N;/" ios/App/App.xcodeproj/project.pbxproj
fi
