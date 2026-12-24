#!/bin/sh
# Installs MacroTouch, or updates it, on macOS and Linux:
#   curl -fsSL https://raw.githubusercontent.com/KadenK/macrotouch/master/install.sh | sh
# It downloads the latest release from GitHub, compares its checksum, and installs it.
set -eu

RELEASE=https://api.github.com/repos/KadenK/macrotouch/releases/latest

say() { printf '%s\n' "$*"; }
fail() {
  printf 'MacroTouch was not installed: %s\n' "$*" >&2
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }

# Sets $release to the facts about the latest release, one per line, and $version.
find_release() {
  release=$(curl -fsSL "$RELEASE" | tr ',' '\n')
  version=$(printf '%s\n' "$release" | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p')
  [ -n "$version" ] || fail "GitHub didn't answer. Try again later."
}

# Downloads the release's file with the name $1, and sets $file to where it is.
download() {
  # GitHub lists the checksum of each file before its address.
  found=$(printf '%s\n' "$release" | grep -E '"(digest|browser_download_url)":' | grep -B 1 "/$1\"") ||
    fail "the latest release has no file for this computer."
  url=$(printf '%s\n' "$found" | sed -n 's/.*"browser_download_url": *"\([^"]*\)".*/\1/p')
  expected=$(printf '%s\n' "$found" | sed -n 's/.*"digest": *"sha256:\([^"]*\)".*/\1/p')
  file=$tmp/${url##*/}
  say "Downloading $url"
  curl -fL --progress-bar -o "$file" "$url" || fail "the download didn't finish."
  if has sha256sum; then actual=$(sha256sum "$file"); else actual=$(shasum -a 256 "$file"); fi
  [ "${actual%% *}" = "$expected" ] || fail "the download is damaged: its checksum is wrong."
}

install_mac() {
  # Also right in a terminal that runs under Rosetta, where uname says x86_64.
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then
    image=MacroTouch-$version-arm64.dmg
  else
    image=MacroTouch-$version.dmg
  fi
  apps=/Applications
  if [ ! -w "$apps" ]; then
    apps=$HOME/Applications
    mkdir -p "$apps"
  fi
  app=$apps/MacroTouch.app
  if pgrep -f "$app/Contents/MacOS/" >/dev/null; then fail "it is running. Quit it from the menu bar, then try again."; fi

  download "$image"
  mkdir "$tmp/dmg"
  hdiutil attach "$file" -mountpoint "$tmp/dmg" -nobrowse -readonly >/dev/null 2>&1 || fail "the disk image didn't open."
  mounted=$tmp/dmg
  # Copied first, so that a failure leaves the installed version as it was.
  rm -rf "$app.new"
  cp -R "$tmp/dmg/MacroTouch.app" "$app.new" || fail "it couldn't be copied to $apps."
  rm -rf "$app"
  mv "$app.new" "$app"
  say "MacroTouch is in $apps."
}

as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }

install_linux() {
  [ "$(uname -m)" = x86_64 ] || fail "there is only a version for x86-64 computers."
  # A system that is an image, such as Silverblue, can't simply add a package.
  packages=yes
  if [ -e /run/ostree-booted ]; then packages=no; fi
  if [ "$(id -u)" != 0 ] && ! has sudo; then packages=no; fi

  if [ $packages = yes ] && has apt-get; then
    download "macrotouch_${version}_amd64.deb"
    as_root apt-get install -y "$file" || fail "apt-get reported an error."
  elif [ $packages = yes ] && has dnf; then
    download "macrotouch-$version.x86_64.rpm"
    as_root dnf install -y "$file" || fail "dnf reported an error."
  elif [ $packages = yes ] && has zypper; then
    download "macrotouch-$version.x86_64.rpm"
    as_root zypper --non-interactive install --allow-unsigned-rpm "$file" || fail "zypper reported an error."
  else
    download "MacroTouch-$version.AppImage"
    app=$HOME/.local/bin/MacroTouch.AppImage
    menu=${XDG_DATA_HOME:-$HOME/.local/share}/applications
    mkdir -p "$HOME/.local/bin" "$menu"
    chmod +x "$file"
    mv "$file" "$app"
    printf '[Desktop Entry]\nType=Application\nName=MacroTouch\nExec="%s"\nCategories=Utility;\n' "$app" >"$menu/macrotouch.desktop"
    say "MacroTouch is in $app."
  fi
  say "Open MacroTouch from your applications. If it was running, quit it first to get the new version."
}

clean_up() {
  if [ -n "$mounted" ]; then hdiutil detach "$mounted" >/dev/null 2>&1 || true; fi
  rm -rf "$tmp"
}

# Called on the last line, so that half a script does nothing.
main() {
  mounted=
  tmp=$(mktemp -d)
  trap clean_up EXIT
  trap 'exit 1' INT TERM
  # apt-get reads the package as a user of its own.
  chmod 755 "$tmp"
  find_release
  case $(uname -s) in
    Darwin) install_mac ;;
    Linux) install_linux ;;
    *) fail "this script is for macOS and Linux. For Windows, download it from https://github.com/KadenK/macrotouch/releases/latest" ;;
  esac
}

main
