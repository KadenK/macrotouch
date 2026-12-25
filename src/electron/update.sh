#!/bin/sh
# Puts a new version of MacroTouch in place of the one that is installed, on macOS and Linux. The desktop app runs it,
# see updater.cjs, after it has downloaded the file and compared its checksum. To install or update by hand, use
# install.sh from the repository instead.
#   update.sh install <mac|appimage|deb|rpm> <downloaded file> <installed app>    while the app is still running
#   update.sh restart <mac|appimage|deb|rpm> <installed app> <process id>         then waits for it to quit, and opens it
# Whatever can go wrong should do so in the first step, when the app is still there to say it.
set -eu

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }

# There is no terminal for sudo to ask in. pkexec shows the desktop's own password dialog.
as_root() {
  if [ "$(id -u)" = 0 ]; then
    "$@" || fail "$1 couldn't install the package."
    return
  fi
  status=0
  pkexec "$@" || status=$?
  case $status in
    0) ;;
    126) fail "The update needs your password to install the package." ;;
    127) fail "The system couldn't ask for your password." ;;
    *) fail "$1 couldn't install the package." ;;
  esac
}

install_mac() {
  image=$(dirname "$file")/image
  mkdir -p "$image"
  hdiutil attach "$file" -mountpoint "$image" -nobrowse -readonly >/dev/null || fail "The disk image didn't open."
  copied=yes
  rm -rf "$app.new"
  cp -R "$image/MacroTouch.app" "$app.new" || copied=no
  hdiutil detach "$image" >/dev/null || true
  [ $copied = yes ] || {
    rm -rf "$app.new"
    fail "The new version couldn't be copied to $(dirname "$app")."
  }
}

install_appimage() {
  # Copied first, so that a full disk leaves the installed version as it was. The running one keeps the old file.
  if ! { cp "$file" "$app.new" && chmod 755 "$app.new" && mv -f "$app.new" "$app"; }; then
    rm -f "$app.new"
    fail "The new version couldn't be copied to $(dirname "$app")."
  fi
}

install_rpm() {
  if has dnf; then
    as_root dnf install -y "$file"
  else
    as_root zypper --non-interactive install --allow-unsigned-rpm "$file"
  fi
}

# Waits up to $2 seconds for process $1 to end.
wait_for() {
  tries=0
  while kill -0 "$1" 2>/dev/null; do
    [ $tries -lt "$2" ] || return 1
    tries=$((tries + 1))
    sleep 1
  done
}

restart() {
  # Still open, so there is nothing to reopen.
  wait_for "$pid" 60 || fail "MacroTouch didn't quit."

  # The app stops the server it started, but not one that an earlier run left behind. That one would go on as the old
  # version. Only a process of this user with exactly the command line in $MACROTOUCH_MASTER_COMMAND is stopped, so one
  # run from a checkout is left alone.
  for server in $(ps -ww -u "$(id -u)" -o pid= -o args= | awk '
    { id = $1; sub(/^ *[0-9]+ /, "") }
    $0 == ENVIRON["MACROTOUCH_MASTER_COMMAND"] { print id }'); do
    kill "$server" 2>/dev/null || continue
    wait_for "$server" 10 || kill -9 "$server" 2>/dev/null || true
  done
  unset MACROTOUCH_MASTER_COMMAND

  result=
  if [ "$kind" = mac ]; then
    rm -rf "$app.old"
    if mv "$app" "$app.old" && mv "$app.new" "$app"; then
      rm -rf "$app.old"
    else
      [ -e "$app" ] || mv "$app.old" "$app"
      result=--update-failed
    fi
    exec open "$app" ${result:+--args "$result"}
  fi
  exec "$app"
}

# Called on the last line, so that the shell has read all of it before the file is replaced or deleted.
main() {
  step=$1
  kind=$2
  case $step in
    install)
      file=$3
      app=$4
      case $kind in
        mac) install_mac ;;
        appimage) install_appimage ;;
        deb) as_root apt-get install -y "$file" ;;
        rpm) install_rpm ;;
        *) fail "Unknown kind of package: $kind" ;;
      esac
      ;;
    restart)
      app=$3
      pid=$4
      restart
      ;;
    *) fail "Unknown step: $step" ;;
  esac
}

main "$@"
