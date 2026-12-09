#!/usr/bin/env bash
# Round 237: AI image edits through the Codex CLI (your own ChatGPT login; Codex calls its built-in image tool, not code drawing).
# One edit per call, always starting from the given source image (never chain edits), result saved next to nothing else:
#   tools/codex_edit.sh <source.png> <out.png> "<edit instruction in English>"
# Several can run at once (each gets its own temp folder). ~1-2 min each. Check the result with the shift-search in
# tools/sheep_rig_dir.py (residual < 60) before using it as a mask.
set -euo pipefail
SRC=$(cd "$(dirname "$1")" && pwd)/$(basename "$1"); OUT=$2; EDIT=$3
CODEX=${CODEX:-"$LOCALAPPDATA/Programs/OpenAI/Codex/bin/codex.exe"}
[ -x "$CODEX" ] || CODEX=codex
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
cp "$SRC" "$W/source.png"
cat > "$W/prompt.txt" <<EOF
Use your image generation / image editing tool (do not draw with code, do not use Python/PIL) to edit the attached image source.png.

Edit instruction for the image model:
"$EDIT"

Save the result as result.png in the current directory (same canvas size as the input, PNG with real transparency). Do not modify source.png. When done, reply with just the saved file path.
EOF
(cd "$W" && "$CODEX" exec -s workspace-write --skip-git-repo-check -i source.png - < prompt.txt > log.txt 2>&1) || { tail -20 "$W/log.txt"; exit 1; }
[ -f "$W/result.png" ] || { echo "no result.png"; tail -20 "$W/log.txt"; exit 1; }
cp "$W/result.png" "$OUT"; echo "saved $OUT"
