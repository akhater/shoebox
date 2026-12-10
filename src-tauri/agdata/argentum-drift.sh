#!/usr/bin/env bash
# Has Argentum's edited rule moved since this crate was checked against it?
#
# Compares each Argentum file the rule depends on with its SHA-256 when this
# crate was proven against Argentum (main at ea7fc370, 2026-12-10). A change
# is not necessarily a change of rule; it means the differential check should
# be run again (see the README), then the hashes below updated.
#
#   argentum-drift.sh            # Argentum's main branch, from GitHub
#   argentum-drift.sh <folder>   # a local Argentum checkout
#
# Names each file that changed or is gone; exits 1 when one changed, 2 when
# one is gone.
set -euo pipefail

PINNED='
49074d0365a09777c3a7353124c7c9a3d8d34f7026a34876946eea998c78cdd0 src-tauri/engine/src/rm_film_looks.tsv
3902e840afb7381a898703b79c4106b71375e2251b423b5cca88316f4c48ef67 src-tauri/engine/src/rm_lens_builtin.rs
ecef96791500defb2b0bce79d3b9bf7287b560c888c4d058a90b0f48fc9c2819 src-tauri/src/app_settings.rs
3682c77dd58ac2e06902a0e808309f8610edd201687f76ae4e55812d63e8268e src-tauri/src/exif_processing.rs
3302dd6ff653eebdda2588323f9b08e6f9028f86e3929a85bc68ccf06564dab1 src-tauri/src/file_management.rs
94251fbeea4a73a6f35652b79b3b88dbe3b992838d4255b58b28d12730777a8e src-tauri/src/formats.rs
1c14d911b2038382571a52b582a66ca7e3e31821a58b099bdeb15cf21a322b4e src-tauri/src/guided_perspective.rs
c0dc18dfa274b9edfd8faeba34a589019bb9b7cd34b27a997e43f7e80a859434 src-tauri/src/image_processing.rs
a613526f5906cd24d89bf730e5c07d1d5b89dfc97d6696d86fb6c69e02b0a17b src-tauri/src/mods/black_white.rs
e5693d37eb6c160d7787457422da405fe7e9a8e79dfc557b07d21d6dd95f08bb src-tauri/src/mods/camera_look.rs
92abd0d71603bacfcc3cca27102827125152b11727bfe9e3872ca91c9236ce86 src-tauri/src/mods/clipping.rs
e1d35ea7e03da3faa485ec45359899027ff9c55750d9f61c5c0951afd45b28a9 src-tauri/src/mods/color_grade.rs
a3eeae76bf7f3f24bc58d034d1b2828914a2aa8cf6a55b98b2d44a78760b07c7 src-tauri/src/mods/curve_limit.rs
43ba072ec05f6345a331df6c974ef20eb83ef2046cff0b4a80aaa3462dc3a3f3 src-tauri/src/mods/dng_baseline.tsv
c0aab3b13fb1a7f53824f9623153a52a57fac27c789e2a14881769e9c731f4dd src-tauri/src/mods/dng_standard.rs
be55300dbd6baabf61c7576e9b660b6d2103aba55663aa6752af3ee9caa8663d src-tauri/src/mods/edit_status.rs
72746ff9312708092d2fbc1b6f5cc95d18308474cc347cd24c476faa929574db src-tauri/src/mods/file_ops.rs
8f1ceacb2a810a665f68c5d072fdd11907d17fb21edd235f8632de8ed38209b8 src-tauri/src/mods/film_lut.rs
d6c277e526f4086ad61dc86cd71d97b29c8bad703ffdb4da47455f54983e4d84 src-tauri/src/mods/fuji_ish.rs
8b6853459253b4964094fbbd090ffe7eda072c71afea5e8287d22582605e695a src-tauri/src/mods/highlight_rule.rs
ae3460446aa5d303f3cce68825039cef2d17895272e7600d7b702720055982d3 src-tauri/src/mods/lens_builtin.rs
59d1bfe11fbb710409f09ade9efa5b684598685590b145bc805e306ee7570da1 src-tauri/src/mods/look_grain.rs
f0764c61026be71d4470e393e13b8ce3185fe1be15751e0bfb1ce3ec00df4f40 src-tauri/src/mods/profile_correction.rs
3cc2d41f49a7b94964e3b42be7ff94def44d7966d8a18fccaadd8f49950476ee src-tauri/src/mods/provider_look.rs
0e716f422d7636fc2109038763b27129dd9d48306a018c0ac5ebba6c51a39f2d src-tauri/src/mods/raw_tone.rs
2373ffa723d1d739bc23b3d7995cd58ce5abd9eb6cc7b54e627209941cacdfc0 src-tauri/src/mods/salvage.rs
390f72308c5b98689aaf8d977df01dcf21df89f3c4726ab0fd5aa1b9c14aa923 src-tauri/src/mods/sharpen.rs
4e766d3196ee66e2f320f2fd6c1106926a8894e16e5196de723e8dfb5b4422b9 src-tauri/src/mods/tif_raw.rs
04bd0bb525179bee78c92182c9a819612d61deb703c70ab202231ba7b734fcf8 src-tauri/src/white_balance.rs
b0ed8ca26a6603ede086e97bc5608abf31576628e2b1ddae2bf8b04c2ecaab46 src/argentum/defaultAdjustments.json
3742582e28a20a4a340282414e6e8f94f5fa7c4491f771a2f2a024b9eeeb1823 src/utils/defaultAdjustments.json
'

ROOT="${1:-}"
fetch() {
  if [ -n "$ROOT" ]; then
    cat "$ROOT/$1"
  else
    curl -fsSL --max-time 30 "https://raw.githubusercontent.com/akhater/Argentum/main/$1"
  fi
}

TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT
changed=0
gone=0
while read -r pinned file; do
  [ -n "$file" ] || continue
  if ! fetch "$file" > "$TMP" 2> /dev/null; then
    echo "gone: $file"
    gone=1
  elif [ "$(tr -d '\r' < "$TMP" | sha256sum | cut -c1-64)" != "$pinned" ]; then
    echo "changed: $file"
    changed=1
  fi
done <<< "$PINNED"
[ "$gone" = 0 ] || exit 2
[ "$changed" = 0 ] || exit 1
