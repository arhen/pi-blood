#!/bin/sh
# Installs one prebuilt program, pi-blood, in ~/.local/bin. No sudo, nothing else is changed.
#   PI_BLOOD_INSTALL_DIR  another directory
#   PI_BLOOD_VERSION      a release tag instead of the latest
set -eu

main() {
	fail() { printf 'pi-blood: %s\n' "$*" >&2; exit 1; }
	get() { curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 "$1" -o "$2"; }
	sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
	case "$(uname -s) $(uname -m)" in
	'Darwin arm64')
		[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 15 ] || fail "macOS 15 or newer is needed."
		name=pi-blood-macos-arm64.tar.gz needs="macOS 15 or newer" ;;
	'Linux x86_64') name=pi-blood-linux-x86_64.tar.gz needs="glibc 2.35 or newer and a processor with AVX2" ;;
	'Linux aarch64' | 'Linux arm64') name=pi-blood-linux-arm64.tar.gz needs="glibc 2.35 or newer" ;;
	*) fail "there is no prebuilt program for $(uname -s) on $(uname -m). Build it from source instead." ;;
	esac
	bin=${PI_BLOOD_INSTALL_DIR:-"$HOME/.local/bin"}
	case $bin in /*) ;; *) fail "PI_BLOOD_INSTALL_DIR must be an absolute path." ;; esac
	tag=${PI_BLOOD_VERSION:-latest}
	case $tag in '' | *[!0-9A-Za-z._-]*) fail "not a release tag: $tag" ;; esac
	url=https://github.com/arhen/pi-blood/releases
	if [ "$tag" = latest ]; then url=$url/latest/download; else url=$url/download/$tag; fi
	tmp=$(mktemp -d "${TMPDIR:-/tmp}/pi-blood.XXXXXX")
	new=
	trap 'rm -rf "$tmp"; [ -z "$new" ] || rm -f "$new"' EXIT
	get "$url/$name" "$tmp/$name" || fail "could not download release $tag."
	get "$url/$name.sha256" "$tmp/sum" || fail "the release has no checksum."
	[ "$(cut -d' ' -f1 <"$tmp/sum")" = "$(sum "$tmp/$name")" ] || fail "the checksum does not match. Nothing was installed."
	# Only the program is taken from the archive, so its paths do not matter.
	tar -xOzf "$tmp/$name" pi-blood >"$tmp/pi-blood" || fail "the archive is damaged."
	[ "$(uname -s)" != Darwin ] || codesign --verify --strict "$tmp/pi-blood" || fail "the program is damaged."
	mkdir -p "$bin"
	[ ! -d "$bin/pi-blood" ] || fail "$bin/pi-blood is a directory."
	# A new file each time: macOS stops a signed program that is overwritten in place.
	new=$(mktemp "$bin/.pi-blood.XXXXXX")
	install -m 755 "$tmp/pi-blood" "$new"
	"$new" --version >/dev/null 2>&1 || fail "the program does not run here. It needs $needs. Nothing was installed."
	mv -f "$new" "$bin/pi-blood"
	new=
	printf 'Installed %s in %s\n' "$("$bin/pi-blood" --version)" "$bin/pi-blood"
	case ":$PATH:" in *":$bin:"*) ;; *) printf 'Add it to your PATH: export PATH="%s:$PATH"\n' "$bin" ;; esac
}

# At the end, so that a download that was cut off does nothing.
main
