#!/bin/bash
# Merges every finished subagent branch into main, keeps only merges that check, then runs all tests.
# Usage: parity/integrate.sh [lane...]
cd "$(dirname "$0")/.." || exit 1
export PATH=$PWD/parity/bin:$HOME/.blood/bin:$PATH BROWSER=/usr/bin/true
[ -z "$(git status --porcelain)" ] || { echo "main has uncommitted changes"; exit 1; }
before=$(git rev-parse HEAD)
for b in $(git branch --list 'subagents/*' --format '%(refname:short)' --sort=committerdate); do
	l=${b##*/}
	[ $# = 0 ] || [[ " $* " == *" $l "* ]] || continue
	# A lane that was restarted continues on its newest branch.
	[ "$b" = "$(git branch --list "subagents/*/$l" --sort=-creatordate --format '%(refname:short)' | grep -m1 run_mxzwh || echo "$b")" ] || continue
	# What the harness saved in the middle of an edit is not finished work.
	[[ $(git log -1 --format=%s "$b") == *"recovered after interrupted"* ]] && b=$b~1
	n=$(git rev-list --count main.."$b"); [ "$n" = 0 ] && continue
	prev=$(git rev-parse HEAD)
	if ! git merge --no-ff -q -m "Merge $l lane" "$b" >/dev/null 2>&1; then
		echo "$l: CONFLICT in $(git diff --name-only --diff-filter=U | tr '\n' ' ')"; git merge --abort 2>/dev/null; continue
	fi
	c=$(blood check 2>&1)
	if grep -q '^ok: check' <<<"$c"; then echo "$l: merged $n"; else echo "$l: CHECK FAILS, undone"; grep -A4 rejected <<<"$c" | cut -c1-220 | head -10; git reset -q --hard "$prev"; fi
done
[ "$(git rev-parse HEAD)" = "$before" ] && { echo "nothing new"; exit 0; }
blood test 2>&1 | grep -E -A3 'fail cases|^ok|listed=' | cut -c1-330 | head -40
built=$(blood build pi.main -o ./pi 2>&1) && tail -1 <<<"$built" || { echo "BUILD FAILS"; head -12 <<<"$built" | cut -c1-220; exit 1; }
node test/e2e.mjs | grep -v '^ok'; echo "e2e ${PIPESTATUS[0]}"
node parity/ledger.mjs check; echo "ledger $?"
