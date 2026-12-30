#!/bin/bash
# builds the app's own ffmpeg + ffprobe: sound only, no gpl parts (LGPL-2.1-or-later), nothing from outside linked in.
# .github/workflows/ffmpeg.yml runs it on a push to the branch build-ffmpeg. bash ffmpeg/build.sh win|mac <out folder>
set -e
V=8.0.4 # not 8.1: it can't open caf files whose packet table comes first
SHA=4ac09a40b68b0d5328c195b264ed92021d821bfc26dfba80c3be25c47aec2e3a
OS=$1; OUT=$(mkdir -p "$2" && cd "$2" && pwd)
W=$(mktemp -d); cd "$W"
curl -sfLO https://ffmpeg.org/releases/ffmpeg-$V.tar.xz
if [ $OS = mac ]; then S=$(shasum -a 256 ffmpeg-$V.tar.xz); else S=$(sha256sum ffmpeg-$V.tar.xz); fi
[ "${S%% *}" = $SHA ] || { echo "wrong download"; exit 1; }
tar xJf ffmpeg-$V.tar.xz; SRC=$W/ffmpeg-$V
# every sound decoder ffmpeg has of its own, no video ones
DEC=$(sed -n '/^\/\* audio codecs \*\//,/^\/\* subtitles \*\//p' $SRC/libavcodec/allcodecs.c | grep -oE 'ff_[a-z0-9_]+_decoder' | sed 's/^ff_//; s/_decoder$//' | grep -vE '^lib|_at$|_mediacodec$' | sort -u | paste -sd, -)
make1() { # <folder> <more options>
  mkdir -p $W/$1; cd $W/$1; shift
  $SRC/configure --disable-autodetect --disable-doc --disable-debug --disable-ffplay --disable-network --disable-avdevice \
    --disable-decoders --enable-decoder=$DEC --disable-encoders --enable-encoder='pcm_*,flac' \
    --disable-muxers --enable-muxer=wav,aiff,flac --disable-hwaccels --disable-bsfs --disable-filters --enable-filter=aresample,aformat,anull,atrim,abuffer,abuffersink \
    --disable-protocols --enable-protocol=file,pipe,fd "$@" || { tail -30 ffbuild/config.log; exit 1; }
  grep -q '^#define CONFIG_GPL 0' config.h && grep -q '^#define CONFIG_NONFREE 0' config.h
  make -j4 > make.log 2>&1 || { tail -40 make.log; exit 1; }
}
if [ $OS = win ]; then
  (make1 b --extra-ldflags=-static); strip b/ffmpeg.exe b/ffprobe.exe; cp b/ffmpeg.exe b/ffprobe.exe "$OUT"
else
  for A in arm64 x86_64; do
    (make1 $A --arch=$A --enable-cross-compile --target-os=darwin --cc="clang -arch $A" --extra-cflags=-mmacosx-version-min=11.0 --extra-ldflags=-mmacosx-version-min=11.0)
  done
  for F in ffmpeg ffprobe; do lipo -create arm64/$F x86_64/$F -output "$OUT/$F"; strip "$OUT/$F"; codesign -f -s - "$OUT/$F"; done
fi
cp $SRC/COPYING.LGPLv2.1 "$OUT"
"$OUT"/ffmpeg* -version | head -3; ls -la "$OUT"
