#!/bin/sh
# Installs one prebuilt program, pi-blood, in ~/.local/bin. No sudo, nothing else is changed.
#   PI_BLOOD_INSTALL_DIR  another directory
#   PI_BLOOD_VERSION      a release tag instead of the latest
set -eu

main() {
	fail() { printf 'pi-blood: %s\n' "$*" >&2; exit 1; }
	get() { curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 "$1" -o "$2"; }
	[ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] || fail "only Macs with Apple Silicon have a prebuilt program. Build it from source instead."
	[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 15 ] || fail "macOS 15 or newer is needed."
	bin=${PI_BLOOD_INSTALL_DIR:-"$HOME/.local/bin"}
	case $bin in /*) ;; *) fail "PI_BLOOD_INSTALL_DIR must be an absolute path." ;; esac
	tag=${PI_BLOOD_VERSION:-latest}
	case $tag in '' | *[!0-9A-Za-z._-]*) fail "not a release tag: $tag" ;; esac
	url=https://github.com/arhen/pi-blood/releases
	if [ "$tag" = latest ]; then url=$url/latest/download; else url=$url/download/$tag; fi
	name=pi-blood-macos-arm64.tar.gz
	tmp=$(mktemp -d "${TMPDIR:-/tmp}/pi-blood.XXXXXX")
	new=
	trap 'rm -rf "$tmp"; [ -z "$new" ] || rm -f "$new"' EXIT
	get "$url/$name" "$tmp/$name" || fail "could not download release $tag."
	get "$url/$name.sha256" "$tmp/sum" || fail "the release has no checksum."
	[ "$(cut -d' ' -f1 <"$tmp/sum")" = "$(shasum -a 256 "$tmp/$name" | cut -d' ' -f1)" ] || fail "the checksum does not match. Nothing was installed."
	# Only the program is taken from the archive, so its paths do not matter.
	tar -xOzf "$tmp/$name" pi-blood >"$tmp/pi-blood" || fail "the archive is damaged."
	codesign --verify --strict "$tmp/pi-blood" || fail "the program is damaged."
	mkdir -p "$bin"
	[ ! -d "$bin/pi-blood" ] || fail "$bin/pi-blood is a directory."
	# A new file each time: macOS stops a signed program that is overwritten in place.
	new=$(mktemp "$bin/.pi-blood.XXXXXX")
	install -m 755 "$tmp/pi-blood" "$new"
	mv -f "$new" "$bin/pi-blood"
	new=
	printf 'Installed %s in %s\n' "$("$bin/pi-blood" --version)" "$bin/pi-blood"
	case ":$PATH:" in *":$bin:"*) ;; *) printf 'Add it to your PATH: export PATH="%s:$PATH"\n' "$bin" ;; esac
}

# At the end, so that a download that was cut off does nothing.
main
