#!/bin/bash
# Render today's Tumbleberry Town Short.
#   bash kids-channel/daily.sh <rhyme-id>      -> kids-channel/out/<date>-<id>.mp4 (under 5 MB) + cover jpg
# Sets up the Python voice env and Kokoro model on first run (free, local, ~340 MB).
set -euo pipefail
ID="$1"
HERE="$(cd "$(dirname "$0")" && pwd)"; RS="$HERE/rhyme-studio"; OUT="$HERE/out"; mkdir -p "$OUT" "$RS/data" "$RS/renders"
FH="$HOME/.faceless-shorts"; VENV="$FH/venv"; KDIR="$FH/kokoro"
if ! "$VENV/bin/python" -c "import kokoro_onnx, scipy" 2>/dev/null; then
  python3 -m venv "$VENV"; "$VENV/bin/pip" install -q numpy scipy kokoro-onnx
fi
mkdir -p "$KDIR"
for f in kokoro-v1.0.onnx voices-v1.0.bin; do
  [ -s "$KDIR/$f" ] || curl -sSL -o "$KDIR/$f" "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$f"
done
cd "$RS"
printf '{"voice":"af_heart","speed":0.85,"segments":["%s"],"channel_intro":false}\n' "$ID" > build.json
"$VENV/bin/python" -I gen_audio.py .
export CHROME="${CHROME:-$(ls -d /opt/pw-browsers/chromium-*/chrome-linux*/chrome 2>/dev/null | head -1)}" SOFTWARE_GL=1 QS='&res=0.6&aa=0&shadow=1024' FPS=24
node tools/capture.mjs check | tail -1
node tools/capture.mjs sheet "$OUT/$ID-sheet.jpg" 1 8 >/dev/null
node tools/capture.mjs video renders/raw.mp4
D=$(date -u +%Y-%m-%d)
ffmpeg -v error -y -i renders/raw.mp4 -c:v libx264 -crf 26 -preset slow -c:a aac -b:a 128k -movflags +faststart "$OUT/$D-$ID.mp4"
ffmpeg -v error -y -ss 20 -i renders/raw.mp4 -frames:v 1 "$OUT/$D-$ID-cover.jpg"
ls -la "$OUT/$D-$ID.mp4"
