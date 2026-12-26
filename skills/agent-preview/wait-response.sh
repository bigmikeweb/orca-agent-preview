#!/bin/sh
# Wait until the user submits an *.agent.html form, then print the response JSON.
# Usage: wait-response.sh <file> [timeout-seconds, default 1800]
# Exit: 0 answered, 1 usage or missing file, 2 timed out.
# It waits for the response block to change, so an older response already in the file does not count:
# run this right after writing or rewriting the file.
set -eu
file=${1:?usage: wait-response.sh <file> [timeout-seconds]}
timeout=${2:-1800}
[ -f "$file" ] || { echo "no such file: $file" >&2; exit 1; }

extract() {
  # The JSON between the orca-response script tags (it spans several lines).
  # Only a real id attribute counts, not data-id.
  awk '/(^|[ \t"])id="orca-response"/{on=1; sub(/(^|.*[ \t"])id="orca-response"[^>]*>/, "")} on{ if (sub(/<\/script>.*/, "")) { print; exit } print }' "$file"
}

before=$(extract)
elapsed=0
while [ "$elapsed" -lt "$timeout" ]; do
  now=$(extract)
  if [ -n "$now" ] && [ "$now" != "$before" ]; then
    printf '%s\n' "$now"
    exit 0
  fi
  sleep 2
  elapsed=$((elapsed + 2))
done
echo "timed out after ${timeout}s waiting for a response in $file" >&2
exit 2
