#!/bin/bash
# Asks for your lane's branch to land on main, and returns at once. A worker tests all waiting branches together and
# moves main when everything passes.
#   parity/land.sh          from your worktree, everything committed
#   parity/land.sh status   how your last request went
root=$HOME/Code/personal/pi-blood q=/tmp/pi-blood-land
export PATH=$root/parity/bin:$HOME/.blood/bin:$PATH BROWSER=/usr/bin/true
mkdir -p $q; cd "$(git rev-parse --show-toplevel)" || exit 1
b=$(git branch --show-current); l=${b##*/}
# Lanes started one by one are all called task_1.
[ "$l" = task_1 ] && { r=${b%/*}; l=${r##*/}; }
[[ $b == subagents/* ]] || { echo "run this in your lane's worktree, on its branch"; exit 1; }
[ "$1" = status ] && { [ -e $q/$l.ask ] && echo "waiting"; cat $q/$l.result 2>/dev/null || echo "no result yet"; exit 0; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "commit your work first"; exit 1; }
if ! $root/parity/commit.sh merge -q -m "Merge main into $l" main; then
	echo "main conflicts with your branch in: $(git diff --name-only --diff-filter=U | tr '\n' ' ')"
	echo "Resolve, keep both sides' behavior, commit, and run this again."; exit 1
fi
c=$(blood check 2>&1); tail -1 <<<"$c" | grep -q '^ok' || { echo "does not check"; grep -A4 rejected <<<"$c" | head -20; exit 1; }
rm -f $q/$l.result; git rev-parse HEAD >$q/$l.ask
echo "asked to land $(git log -1 --format='%h'); go on working, and look with: parity/land.sh status"
nohup /usr/bin/lockf -k -t 0 $q/worker.lock /bin/bash $root/parity/land-worker.sh >>$q/worker.log 2>&1 </dev/null &
