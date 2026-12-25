#!/bin/bash
# Usage: bench/senja/compare.sh [scenario...]. Runs the real pi with the user's pi-senja and ./pi (PI overrides) on
# the same slow scripted replies and compares what stands between the prompt and the editor, frame by frame.
# The real pi gets a temporary agent directory and home; the user's own files are only read. REALS=n records the
# real pi n times: a frame that only one recording of its moving screen caught still counts as one of its frames.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd)
export UPSTREAM=${UPSTREAM:-$HOME/.pi/agent/bin/pi} SENJA=${SENJA:-$HOME/Code/personal/pi-extensions/packages/add/pi-senja/src/index.ts}
dir=$(mktemp -d); trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$dir"' EXIT
cp "${PI:-$root/pi}" "$dir/pi-blood"
printf '#!/bin/bash\nexec "%s" ${CONTINUE:-} "$@"\n' "$dir/pi-blood" >"$dir/blood"; chmod +x "$dir/blood"
printf '#!/bin/bash\nexec "$UPSTREAM" --agent-dir "$HOME/agent" --offline ${SESSION:---no-session} ${CONTINUE:-} -ne -ns -np -nc -e "$SENJA" ${EXTRA:-} "$@"\n' >"$dir/real"; chmod +x "$dir/real"
[ $# -gt 0 ] || set -- same inner par fail code edit many double mixed long esc
port=${PORT:-8871} bad=0
for hide in true false; do for s in "$@"; do
	port=$((port + 1)); node "$here/mock.mjs" "$s" "$port" >"$dir/up" & mock=$!
	until [ -s "$dir/up" ]; do kill -0 $mock 2>/dev/null || { echo "the mock did not start on port $port"; exit 2; }; sleep 0.1; done
	runs=()
	for who in blood real $(seq -f real%g 2 "${REALS:-1}"); do
		h=$dir/$s-$hide-$who; mkdir -p "$h/work" "$h/agent" "$h/.pi-blood"
		echo alpha >"$h/work/a.txt"; echo beta >"$h/work/b.txt"
		echo "{\"hideThinkingBlock\":$hide,\"tuiMode\":\"${MODE:-regular}\",\"quietStartup\":true}" | tee "$h/agent/settings.json" >"$h/.pi-blood/settings.json"
		echo "{\"providers\":{\"anthropic\":{\"baseUrl\":\"http://127.0.0.1:$port\"}}}" | tee "$h/agent/models.json" >"$h/.pi-blood/models.json"
		case $s in resume*) export SESSION=--approve ;; *) unset SESSION ;; esac
		[ $s = code ] && export EXTRA="-e builtin:codemode --tools +codemode" || unset EXTRA
		case $s in many) export FRAMES=90 ;; *) export FRAMES=60 ;; esac; [ $s = esc ] && export ESC=25 || unset ESC
		PI_OFFLINE=1 PI="$dir/${who%%[0-9]*}" python3 -I "$here/frames.py" record "http://127.0.0.1:$port" "$h" >"$dir/$s-$hide-$who.out" 2>&1 & runs+=($!)
	done
	wait "${runs[@]}"
	case $s in resume*)
		for who in blood real; do
			CONTINUE=-c SESSION=--approve RESUMED=1 PI_OFFLINE=1 PI="$dir/$who" python3 -I "$here/frames.py" record "http://127.0.0.1:$port" "$dir/$s-$hide-$who" >"$dir/$s-$hide-resumed-$who.out" 2>&1
		done ;;
	esac
	kill $mock; wait $mock 2>/dev/null; : >"$dir/up"
	[ -z "${KEEP:-}" ] || cp "$dir/$s-$hide-"*.out "$KEEP/"
	echo "=== $s, hidden thinking $hide"; python3 -I "$here/frames.py" compare "$dir/$s-$hide-blood.out" "$dir/$s-$hide-"real*.out || bad=1
	case $s in resume*)
		echo "--- resumed, against pi"; python3 -I "$here/frames.py" compare "$dir/$s-$hide-resumed-blood.out" "$dir/$s-$hide-resumed-real.out" || bad=1
		echo "--- resumed, against our live screen"; python3 -I "$here/frames.py" same "$dir/$s-$hide-blood.out" "$dir/$s-$hide-resumed-blood.out" || bad=1 ;;
	esac
done; done
exit $bad
