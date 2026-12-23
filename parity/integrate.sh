#!/bin/bash
# Merges finished subagent branches and tests the result in a worktree of its own; main moves only when all of it
# passes, since agents merge main at any moment.
# Usage: parity/integrate.sh [lane...]
root=$(cd "$(dirname "$0")/.." && pwd); cd "$root" || exit 1
export PATH=$root/parity/bin:$HOME/.blood/bin:$PATH BROWSER=/usr/bin/true
[ -z "$(git status --porcelain)" ] || { echo "main has uncommitted changes"; exit 1; }
w=$root/.git/integrate
[ -d "$w" ] || { git worktree prune; git worktree add -q --detach "$w" main; }
[ -d "$w/.blood" ] || cp -cR .blood "$w/.blood"
cd "$w" && git merge --abort 2>/dev/null; git checkout -q --detach main && git reset -q --hard main || exit 1
before=$(git rev-parse HEAD)
for b in $({ git branch --list "subagents/*/extensions" --format "%(refname:short)"; git branch --list "subagents/*" --format "%(refname:short)" --sort=committerdate; } | awk "!s[\$0]++"); do
	l=${b##*/}
	[ $# = 0 ] || [[ " $* " == *" $l "* ]] || continue
	# A lane that was restarted continues on its newest branch.
	[ "$b" = "$(git branch --list "subagents/*/$l" --format '%(refname:short)' | grep -m1 run_mxzwh || echo "$b")" ] || continue
	# What the harness saved in the middle of an edit is not finished work.
	[[ $(git log -1 --format=%s "$b") == *"recovered after interrupted"* ]] && b=$b~1
	n=$(git rev-list --count HEAD.."$b"); [ "$n" = 0 ] && continue
	prev=$(git rev-parse HEAD)
	if ! git merge --no-ff -q -m "Merge $l lane" "$b" >/dev/null 2>&1; then
		echo "$l: CONFLICT in $(git diff --name-only --diff-filter=U | tr '\n' ' ')"; git merge --abort 2>/dev/null; continue
	fi
	c=$(blood check 2>&1)
	if grep -q '^ok: check' <<<"$c"; then echo "$l: merged $n"; else echo "$l: CHECK FAILS, left out"; grep -A4 rejected <<<"$c" | cut -c1-220 | head -10; git reset -q --hard "$prev"; fi
done
[ "$(git rev-parse HEAD)" = "$before" ] && { echo "nothing new"; exit 0; }
good=yes
t=$(blood test 2>&1); tail -1 <<<"$t"; grep -q '^ok ' <<<"$(tail -1 <<<"$t")" || { good=; grep -E -A4 'fail cases|timeout cases|refused' <<<"$t" | cut -c1-300 | head -40; }
built=$(blood build pi.main -o ./pi 2>&1) && tail -1 <<<"$built" || { good=; echo "BUILD FAILS"; head -12 <<<"$built" | cut -c1-220; }
[ -n "$built" ] && { node test/e2e.mjs | grep -v '^ok'; [ "${PIPESTATUS[0]}" = 0 ] && echo "e2e ok" || { good=; echo "e2e FAILS"; }; }
node parity/ledger.mjs check || good=
[ -n "$good" ] || { echo "NOT moved to main; see .git/integrate"; exit 1; }
cd "$root" && git merge -q --ff-only "$(git -C "$w" rev-parse HEAD)" && cp "$w/pi" ./pi && echo "main is now $(git log -1 --format='%h %s')"
