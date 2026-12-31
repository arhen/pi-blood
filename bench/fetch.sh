#!/bin/sh
# Downloads the pinned releases that bench/compare.py runs, checks their published hashes and unpacks each in its own
# directory: bench/fetch.sh [dir]. Nothing is installed and no installer or npm script runs. Needs gh, node and npm.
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

get pi-blood arhen/pi-blood v0.1.12-alpha pi-blood-macos-arm64.tar.gz c13bec93fee13d706aeefaa56fc534027543489241a7495b45cd9d1279d25cc6
get pi-standalone earendil-works/pi v1.12.0 pi-darwin-arm64.tar.gz fbf4a8baf545d3f020c75f69bc4a4222ccad5c30a526c17d54716d7c7069f208
get pi-rust yannelli/pi-rust v1.4.7 pi-v1.4.7-aarch64-apple-darwin.tar.gz 59c488b7505330f83a658c62848f8863f18998783accaceb1c4e68edd5aeeaad
get rpi bigfish1913/pi-rust v1.5.0 rpi-v1.5.0-aarch64-apple-darwin.tar.gz 407e3b32f24bee65fa2f69c1cc2e1beb76e5b041153d5de356d9c927d118d5a4
get pi_agent_rust Dicklesworthstone/pi_agent_rust v0.9.0 pi-darwin-arm64.tar.xz 658d391aec82e1ed5b8d8aef457a3243c2bda1e2df0567f00fc2e77a870ebfc4
get pig Pi-in-Go/PiG v0.9.6 pig-0.9.6-darwin-arm64.tar.gz d8f038b9c4d5ad109326918b095775741824a8a2e1269ed9d8adcc9111dd9c56

get bloodborne sxnzs/bloodborne v0.5.2 bloodborne-macos-arm64.tar.gz 88384d2f8cf9f09903ec0e822f9ace9c7d904c7ed9e226c8307e8bdc597af1ab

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
