#!/usr/bin/env bash
# CI's Python install (toolchain skill, references/ci.md, "What CI installs"). A CPU runner needs
# neither a GPU build of torch nor the reviewer agents' CLIs, so it gets everything in uv.lock
# except:
#   - the CUDA stack (torch, triton, nvidia-*, cuda-*): the CPU wheel of the locked torch replaces
#     it. The lock keeps CUDA torch on purpose: GPU hosts sync from it.
#   - the `agents` dependency group, when the root declares one (rig-core[agents]: about 335 MB).
# Later `uv run` calls need UV_NO_SYNC=1, or they would sync CUDA torch back in. With neither in
# the lock this is a plain `uv sync --locked`.
set -euo pipefail

# One package name per line (bash 3.2 has no mapfile, and this also runs on a Mac).
gpu=$(python3 - <<'PY'
import re, tomllib
for p in tomllib.load(open("uv.lock", "rb")).get("package", []):
    if re.fullmatch(r"torch|triton|nvidia-.+|cuda-.+", p["name"]):
        print(p["name"])
PY
)
torch=$(python3 -c 'import tomllib; print(next((p["version"] for p in tomllib.load(open("uv.lock","rb")).get("package", []) if p["name"]=="torch"), ""))')

flags=()
for name in $gpu; do flags+=(--no-install-package "$name"); done
if python3 -c 'import sys, tomllib; sys.exit(0 if "agents" in tomllib.load(open("pyproject.toml","rb")).get("dependency-groups", {}) else 1)'; then
  flags+=(--no-group agents)
fi
uv sync --locked ${flags[@]+"${flags[@]}"}
if [ -n "$torch" ]; then
  echo "torch $torch: the CPU wheel, in place of $(echo "$gpu" | wc -l | tr -d " ") CUDA-stack packages"
  uv pip install --no-deps "torch==$torch" --index-url https://download.pytorch.org/whl/cpu
fi
