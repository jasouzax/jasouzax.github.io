#!/bin/sh
# Docker provides the outer isolation for the experimental browser.
ulimit -c 0
export ELECTRON_DISABLE_SANDBOX=1
exec /usr/bin/xvfb-run "$@"
