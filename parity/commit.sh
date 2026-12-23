#!/bin/bash
# git commit or git merge, signed; unsigned only when the signing agent does not answer (user decision, 24 December:
# he signs those again later, from the list in .git/unsigned-commits.log). Never changes git's configuration.
#   parity/commit.sh commit -qm "message"      parity/commit.sh merge -q main
verb=$1; shift; case $verb in commit|merge) ;; *) echo "commit or merge only"; exit 2 ;; esac
log=$(cd "$(git rev-parse --git-common-dir)" && pwd)/unsigned-commits.log
before=$(git rev-parse HEAD)
down=${SIGNING_DOWN:-/tmp/pi-blood-signing-down}
unsigned() {
	local rc after
	git "$@"; rc=$?; after=$(git rev-parse HEAD)
	[ "$after" != "$before" ] && ! git cat-file commit HEAD | grep -q '^gpgsig' && echo "$(date '+%F %T') $after $(git branch --show-current) $(git log -1 --format=%s)" >>"$log"
	exit $rc
}
# A failure is remembered for ten minutes, so that lanes do not pile up approval requests.
[ -n "$(find "$down" -mmin -10 2>/dev/null)" ] && unsigned "$verb" --no-gpg-sign "$@"
k=$(git config user.signingkey); t=$(mktemp -d); echo "${k#key::}" >$t/k.pub; echo probe >$t/m
perl -e 'alarm 25; exec @ARGV' ssh-keygen -Y sign -f $t/k.pub -n git $t/m >/dev/null 2>&1
[ -s $t/m.sig ]; ok=$?; rm -rf $t
[ $ok = 0 ] || { touch "$down"; unsigned "$verb" --no-gpg-sign "$@"; }
rm -f "$down"
out=$(perl -e 'alarm 60; exec @ARGV' git "$verb" "$@" 2>&1); rc=$?
[ $rc = 0 ] && { [ -n "$out" ] && echo "$out"; exit 0; }
# Only a signing failure falls back; a conflict, a hook or nothing to commit stays what it is.
if [ $rc = 142 ] || grep -qiE 'sign|agent refused' <<<"$out"; then
	touch "$down"; rm -f "$(git rev-parse --git-path index.lock)"
	if [ "$verb" = merge ] && [ -e "$(git rev-parse --git-path MERGE_HEAD)" ]; then
		[ -z "$(git diff --name-only --diff-filter=U)" ] && unsigned commit --no-gpg-sign -q --no-edit
	else unsigned "$verb" --no-gpg-sign "$@"; fi
fi
echo "$out"; exit $rc
