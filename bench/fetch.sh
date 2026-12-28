#!/bin/sh
# Downloads the pinned releases that bench/compare.py runs, checks their published hashes and unpacks each in its own
# directory: bench/fetch.sh [dir]. Nothing is installed and no installer or npm script runs. Needs gh, git, node, npm and
# Blood 0.0.19 (its path in BLOOD_0_0_19) for bloodborne, which has no macOS release.
set -eu
dir=${1:-/tmp/pi-bench}
[ ! -e "$dir" ] || { echo "$dir exists; remove it first" >&2; exit 1; }
mkdir -p "$dir/dl"
dir=$(cd "$dir" && pwd)

get() { # name, repository, tag, file, sha256
	mkdir -p "$dir/$1"
	gh release download "$3" --repo "$2" -p "$4" -D "$dir/dl/$1"
	echo "$5  $dir/dl/$1/$4" | shasum -a 256 -c -
	case $4 in *.json) ;; *) tar -xf "$dir/dl/$1/$4" -C "$dir/$1" ;; esac
}

get pi-blood arhen/pi-blood v0.1.6-alpha pi-blood-macos-arm64.tar.gz 9ac0d4ae42376e85e22fb8910459430ed3b8d30c0dc5ae3422bbf92fea2ef7e6
get pi-standalone earendil-works/pi v1.12.0 pi-darwin-arm64.tar.gz fbf4a8baf545d3f020c75f69bc4a4222ccad5c30a526c17d54716d7c7069f208
get pi-rust yannelli/pi-rust v0.13.26 pi-v0.13.26-aarch64-apple-darwin.tar.gz 17515666715ed3506e2ae9aa5ed6077a8907abd18f905505cd74a794b59c1a59
get rpi bigfish1913/pi-rust v1.5.0 rpi-v1.5.0-aarch64-apple-darwin.tar.gz 407e3b32f24bee65fa2f69c1cc2e1beb76e5b041153d5de356d9c927d118d5a4
get pi_agent_rust Dicklesworthstone/pi_agent_rust v0.9.0 pi-darwin-arm64.tar.xz 658d391aec82e1ed5b8d8aef457a3243c2bda1e2df0567f00fc2e77a870ebfc4
get pig Pi-in-Go/PiG v0.9.6 pig-0.9.6-darwin-arm64.tar.gz d8f038b9c4d5ad109326918b095775741824a8a2e1269ed9d8adcc9111dd9c56

# The release tag, built as its README says.
blood=${BLOOD_0_0_19:-$HOME/.blood/toolchains/v0.0.19/blood}
git clone -q --depth 1 --branch v0.4.0 https://github.com/sxnzs/bloodborne.git "$dir/bloodborne"
[ "$(git -C "$dir/bloodborne" rev-parse HEAD)" = 9b75592e376914f055aa694b2eca18997dc41cdc ] || { echo "bloodborne v0.4.0 moved" >&2; exit 1; }
(cd "$dir/bloodborne/blood" && "$blood" pkg fetch && "$blood" build app --release -o out/bloodborne)

# As pi's own installer does it: its lockfile, no scripts.
get pi earendil-works/pi v1.12.0 pi-coding-agent-install-package.json 2d29ee73facb3f45bff8b036441c6e5b98428f7a43876010e1bb0a04a85007a0
get pi earendil-works/pi v1.12.0 pi-coding-agent-install-package-lock.json 723aded789de275b7270d54bd36f651275f070aa0f063001518df7536c740b85
cp "$dir/dl/pi/pi-coding-agent-install-package.json" "$dir/pi/package.json"
cp "$dir/dl/pi/pi-coding-agent-install-package-lock.json" "$dir/pi/package-lock.json"
npm ci --prefix "$dir/pi" --ignore-scripts --omit=dev --include=optional --no-audit --no-fund --loglevel=error

# The newest long-term Node.js, to see whether pi depends on the version.
node=node-v26.15.1-darwin-arm64
curl -fsSL "https://nodejs.org/dist/v26.15.1/$node.tar.gz" -o "$dir/dl/$node.tar.gz"
curl -fsSL "https://nodejs.org/dist/v26.15.1/SHASUMS256.txt" -o "$dir/dl/SHASUMS256.txt"
(cd "$dir/dl" && grep " $node.tar.gz\$" SHASUMS256.txt | shasum -a 256 -c -)
mkdir "$dir/node26" && tar -xzf "$dir/dl/$node.tar.gz" -C "$dir/node26" --strip-components 1
echo "ready in $dir"
