#!/usr/bin/env bash
# Start the native wallet the way a desktop menu does, on a virtual screen.
# Usage: scripts/linux-tests/start.sh <wallet binary, AppRun or AppImage>
# Needs xvfb, xdotool, ImageMagick, a C compiler and the headers of libdrm,
# libgbm and libepoxy.
set -euo pipefail

here=$(realpath "$(dirname "$0")")
build=$here/../../src-tauri/target
broken_gbm=$build/broken-gbm.so

fail() {
  echo "FAILED $name: $1"
  cat "$home/log"
  exit 1
}

# Repeat a check for up to 30 seconds.
wait_for() {
  for _ in $(seq 60); do
    if "$@"; then return; fi
    sleep 0.5
  done
  return 1
}

window() { xdotool search --onlyvisible --name "^$1\$" 2>/dev/null | head -n 1; }

has_exited() { ! kill -0 "$pid" 2>/dev/null; }

has_window() { [ -n "$(window "$1")" ]; }

# An empty window has one color, the first page has hundreds.
shows_page() {
  local id colors
  id=$(window "Xian Wallet")
  [ -n "$id" ] || return 1
  colors=$(import -window "$id" png:- 2>/dev/null | identify -format %k - 2>/dev/null) || return 1
  [ "$colors" -gt 50 ]
}

# A CI runner has a desktop portal that never answers. The window waits 30
# seconds for the system's theme from it, so start without a session bus.
launch() {
  env HOME="$home" XDG_DATA_HOME="$home/data" \
    DBUS_SESSION_BUS_ADDRESS=unix:path=/nonexistent "$@" "$wallet" >"$home/log" 2>&1 &
  pid=$!
}

expect_page() {
  wait_for shows_page || fail "the first page did not appear"
  kill "$pid"
}

expect_message() {
  local code=0
  wait_for has_window "Xian Wallet stopped" || fail "no message explains the failure"
  # Without a window manager, a key only arrives after setting the focus.
  xdotool windowfocus --sync "$(window "Xian Wallet stopped")" key Return
  wait_for has_exited || fail "still running after closing the message"
  wait "$pid" || code=$?
  [ "$code" -eq 1 ] || fail "exit code $code after closing the message"
}

run_case() {
  case $name in
    page) launch && expect_page ;;
    broken-driver) launch LD_PRELOAD="$broken_gbm" && expect_page ;;
    # Without any EGL library, WebKit's drawing process cannot start at all.
    renderer-crash) launch __EGL_VENDOR_LIBRARY_FILENAMES=/nonexistent.json && expect_message ;;
    no-storage)
      touch "$home/data/org.xian.wallet.desktop"
      launch && expect_message ;;
  esac
  echo "ok $name"
}

wallet=$(realpath "$1")
if [ -n "${2:-}" ]; then
  name=$2
  home=$(mktemp -d)
  mkdir "$home/data"
  trap 'kill "${pid:-}" 2>/dev/null || true' EXIT
  run_case
  exit
fi

mkdir -p "$build"
# shellcheck disable=SC2046 # one word per compiler flag
cc -shared -fPIC -Wall -o "$broken_gbm" "$here/broken-gbm.c" \
  $(pkg-config --cflags libdrm gbm epoxy) -ldl

# Each case has its own screen and home folder, so they run together.
cases=()
screen=100
for name in page broken-driver renderer-crash no-storage; do
  xvfb-run -a -n $((screen++)) "$0" "$wallet" "$name" &
  cases+=($!)
done
status=0
for pid in "${cases[@]}"; do wait "$pid" || status=1; done
exit $status
