#!/bin/bash
# Lands the branch of the worktree you are in on main, one lane at a time, if everything passes.
# Run it from your worktree with everything committed. It merges main into your branch first; when that conflicts it
# stops, you resolve and commit, and run it again.
root=$HOME/Code/personal/pi-blood
export PATH=$root/parity/bin:$HOME/.blood/bin:$PATH BROWSER=/usr/bin/true
if [ -z "$LANDING" ]; then exec /usr/bin/lockf -k -t 7200 /tmp/pi-blood-landing /usr/bin/env LANDING=1 /bin/bash "$0" "$@"; fi
cd "$(git rev-parse --show-toplevel)" || exit 1
b=$(git branch --show-current)
[[ $b == subagents/* ]] || { echo "run this in your lane's worktree, on its branch"; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "commit your work first"; exit 1; }
merge() {
	git merge -q -m "Merge main into ${b##*/}" main && return
	echo "main conflicts with your branch in: $(git diff --name-only --diff-filter=U | tr '\n' ' ')"
	echo "Resolve, keep both sides' behavior, commit, and run this again soon: main moves."
	exit 1
}
merge
blood check | tail -1 | grep -q '^ok' || { echo "does not check after merging main"; blood check 2>&1 | grep -A4 rejected | head -20; exit 1; }
t=$(blood test 2>&1); tail -1 <<<"$t"; tail -1 <<<"$t" | grep -q '^ok ' || { grep -E -A4 'fail cases|timeout cases|refused' <<<"$t" | cut -c1-300 | head -40; exit 1; }
blood build pi.main -o ./pi 2>&1 | tail -1 | grep '^ok' || { echo "does not build"; exit 1; }
e=$(node test/e2e.mjs) || { grep -v '^ok' <<<"$e"; echo "e2e fails"; exit 1; }
node parity/ledger.mjs check | grep '^false' && exit 1
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "the tests changed tracked files"; exit 1; }
[ -z "$(git -C "$root" status --porcelain --untracked-files=no)" ] || { echo "main has uncommitted changes of the orchestrator; try again in a few minutes"; exit 1; }
git -C "$root" merge -q --ff-only "$b" || { echo "main moved; run this again"; exit 1; }
cp pi "$root/pi"
echo "landed: main is $(git -C "$root" log -1 --format='%h %s')"
