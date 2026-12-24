# shellcheck shell=sh
# The gate of a start in a scope (scopes.mjs inScope): run as `/bin/sh <this file> <program> <words...>`. It says it is
# there on fd 3 and runs the program only after Hoprig answered "go" on fd 4; the program and its words are only
# arguments, never read as a command line. No mark written (fd 3 not there), no "go": the program never runs.
printf . >&3 && read -r go <&4 && [ "$go" = go ] || exit 125
exec 3>&- 4<&-
exec "$@"
