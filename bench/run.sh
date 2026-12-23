#!/bin/bash
# Usage: bench/run.sh [runs]. Compares ./pi with the installed upstream pi (UPSTREAM overrides) on one mock server.
set -euo pipefail
cd "$(dirname "$0")/.."
runs=${1:-15}
upstream=${UPSTREAM:-$HOME/.pi/agent/bin/pi}
export PORT=${PORT:-8791} ANTHROPIC_API_KEY=x PI_OFFLINE=1
export ANTHROPIC_BASE_URL=http://127.0.0.1:$PORT

dir=$(mktemp -d)
export PI_BLOOD_DIR=$dir/blood
model=claude-opus-5-5
printf '{"providers":{"anthropic":{"baseUrl":"%s"}}}' "$ANTHROPIC_BASE_URL" >"$dir/models.json"
trap 'kill $mock 2>/dev/null; rm -rf "$dir"' EXIT
DELTAS=${DELTAS:-2000} node bench/mock.mjs & mock=$!
sleep 1

old=("$upstream" --agent-dir "$dir" --offline --no-session -ne -ns -np -nc --no-themes)
sample() { # label, command...
	local label=$1; shift
	for _ in $(seq "$runs"); do
		/usr/bin/time -l "$@" 2>&1 >"$dir/out" </dev/null |
			awk '/ real /{r=$1; c=$3+$5} /maximum resident/{m=$1} END{print r, c, m/1048576}'
	done | sort -n | awk -v l="$label" '{r[NR]=$1; c+=$2; m+=$3} END{printf "%-22s median %.2fs  cpu %.2fs  rss %.1fMB\n", l, r[int((NR+1)/2)], c/NR, m/NR}'
	tail -c 60 "$dir/out" | tr '\n' ' ' | sed 's/^/    ends: /'; echo
}
sample "version  upstream" "$upstream" --version
sample "version  blood" ./pi --version
sample "print    upstream" "${old[@]}" --model "anthropic/$model" -p hi
sample "print    blood" ./pi --no-session --model $model -p hi
sample "json     upstream" "${old[@]}" --model "anthropic/$model" --mode json hi
sample "json     blood" ./pi --no-session --model $model --mode json hi
