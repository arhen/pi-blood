#!/bin/bash
# Started by land.sh, one at a time. Works in .git/integrate until no request waits.
root=$HOME/Code/personal/pi-blood q=/tmp/pi-blood-land w=$HOME/Code/personal/pi-blood/.git/integrate
export PATH=$root/parity/bin:$HOME/.blood/bin:$PATH BROWSER=/usr/bin/true BLOOD_SLOTS=3
[ -d "$w" ] || { git -C "$root" worktree prune; git -C "$root" worktree add -q --detach "$w" main; }
[ -d "$w/.blood" ] || cp -cR "$root/.blood" "$w/.blood"
cd "$w" || exit 1
# What a stopped worker left running here would hold the compile lock for ever.
tree() { for c in $(pgrep -P "$1"); do tree "$c"; done; echo "$1"; }
for p in $(lsof -t .blood/turn.lock 2>/dev/null); do kill $(tree "$p") 2>/dev/null; done
fresh() { git merge --abort 2>/dev/null; git checkout -q --detach main && git reset -q --hard main; }
passes() { # prints why not
	local t b e
	t=$(blood test 2>&1)
	if ! tail -1 <<<"$t" | grep -q '^ok '; then
		# A busy machine fails tests that wait or measure. Each failed one gets a second try on its own.
		local names again=yes n; names=$(sed -n "s/^ *rerun: blood test '\(.*\)' --engine.*/\1/p" <<<"$t" | sort -u)
		{ [ -n "$names" ] && [ "$(wc -l <<<"$names")" -le 8 ]; } || again=
		[ -n "$again" ] && while IFS= read -r n; do
			n=${n//"'\\''"/"'"}
			blood test "$n" 2>&1 | tail -1 | grep -q '^ok ' || { again=; break; }
			echo "$(date +%T) passed only on the second try: $n" >>$q/flaky.log
		done <<<"$names"
		[ -n "$again" ] || { tail -1 <<<"$t"; grep -E -A5 'fail cases|timeout cases|refused' <<<"$t" | cut -c1-400 | head -60; return 1; }
	fi
	b=$(blood build pi.main -o ./pi 2>&1) || { echo "does not build"; head -20 <<<"$b" | cut -c1-250; return 1; }
	e=$(node test/e2e.mjs) || { echo "e2e fails"; grep -v '^ok' <<<"$e" | head -40; return 1; }
	e=$(node parity/ledger.mjs check) || { echo "the ledger is wrong"; grep '^false' <<<"$e"; return 1; }
}
land() { # lanes; sets $in to those merged
	fresh; in=()
	for l in "$@"; do
		local prev; prev=$(git rev-parse HEAD)
		local out tries=0
		until out=$($root/parity/commit.sh merge -q --no-ff -m "Land $l" "$(cat $q/$l.now)" 2>&1); do
			local files; files=$(git diff --name-only --diff-filter=U | tr '\n' ' ')
			git merge --abort 2>/dev/null; git reset -q --hard "$prev"
			if [ -n "$files" ]; then echo "conflict with main or a lane that lands now, in: $files. Run land.sh again." >$q/$l.result; continue 2; fi
			# The signing agent refuses now and then for a few minutes.
			tries=$((tries + 1)); [ $tries -gt 40 ] && { echo "could not merge: $out" >$q/$l.result; continue 2; }
			sleep 30
		done
		blood check 2>&1 | tail -1 | grep -q '^ok' || { echo "does not check together with main or a lane that lands now. Run land.sh again." >$q/$l.result; git reset -q --hard "$prev"; continue; }
		in+=("$l")
	done
	[ ${#in[@]} -gt 0 ] || return 0
	why=$(passes) || return 1
	until [ -z "$(git -C "$root" status --porcelain --untracked-files=no)" ]; do sleep 10; done
	if ! git -C "$root" merge -q --ff-only "$(git rev-parse HEAD)" 2>/dev/null; then
		# main moved during the run. When that touched only the porting tools, the tests still hold.
		git diff --quiet HEAD...main -- . ':!parity/*.sh' ':!parity/bin' ':!parity/GUIDE.md' ':!parity/ledger.mjs' ':!bench' || return 2
		$root/parity/commit.sh merge -q --no-ff -m "Merge main" main && node parity/ledger.mjs check >/dev/null && git -C "$root" merge -q --ff-only "$(git rev-parse HEAD)" || return 2
	fi
	# A new file each time: macOS kills every start of a signed program overwritten in place while it runs.
	cp pi "$root/pi.new" && mv -f "$root/pi.new" "$root/pi"
	for l in "${in[@]}"; do echo "landed in $(git log -1 --format=%h)" >$q/$l.result; done
	echo "$(date +%T) landed ${in[*]} as $(git log -1 --format=%h)"
}
# Lands the lanes together; when that fails, each half on its own, down to the one that is to blame.
settle() {
	land "$@"; local r=$? l; local merged=("${in[@]}")
	[ $r = 0 ] && return
	if [ $r = 2 ]; then for l in "${merged[@]}"; do [ -e $q/$l.ask ] || mv $q/$l.now $q/$l.ask; done; return; fi
	if [ ${#merged[@]} = 1 ]; then echo "$why" >$q/${merged[0]}.result; echo "$(date +%T) ${merged[0]} fails"; return; fi
	local half=$(((${#merged[@]} + 1) / 2))
	echo "$(date +%T) ${merged[*]} fail together"
	echo "$(date +%T) ${merged[*]}
$why" >$q/together.log
	settle "${merged[@]:0:half}"; settle "${merged[@]:half}"
}
while :; do
	[ "$(du -sm .blood/store-main 2>/dev/null | cut -f1)" -gt 2500 ] 2>/dev/null && rm -rf .blood/store-main
	"$HOME/.blood/bin/blood" cache prune --max-gb 5 >/dev/null 2>&1
	lanes=(); for f in $q/*.ask; do [ -e "$f" ] || continue; l=$(basename "$f" .ask); mv "$f" $q/$l.now; lanes+=("$l"); done
	[ ${#lanes[@]} -gt 0 ] || exit 0
	settle "${lanes[@]}"
done
