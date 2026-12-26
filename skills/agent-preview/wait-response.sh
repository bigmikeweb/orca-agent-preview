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
  # The JSON in the block the plugin writes: its exact opening tag at the end of a line, then "{" alone.
  # Each record is the text after one "<", and the plugin escapes "<" in the JSON, so the block is
  # one record. A copy of it in a comment, script or other text element does not count, unless
  # broken markup leaves nothing else.
  LC_ALL=C awk '
    BEGIN { RS = "<"; open = "script type=\"application/json\" id=\"orca-response\">\n" }
    NR == 1 { next }
    { name = tolower(substr($0, 1, 20)) }
    held != "" {
      if (name ~ /^\/script/) {
        if (live) { print held; done = 1; exit }
        if (first == "") first = held
      }
      held = ""
    }
    index($0, open "{\n") == 1 { held = substr($0, length(open) + 1); live = !comment && (inside == "" || ours) }
    comment { if (index($0, "-->")) comment = 0; next }
    inside != "" {
      if (name ~ ("^/" inside "[ \t\r\n/>]")) inside = ""
      # One of our blocks that runs into another script misses its end tag.
      if (!(ours && name ~ /^script/)) next
    }
    /^!--/ { comment = !index(substr($0, 2), "-->"); next }
    match(name, /^(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)[ \t\r\n\/>]/) {
      inside = substr(name, 1, RLENGTH - 1)
      ours = inside == "script" && $0 ~ /^[^>]*orca-response/
    }
    END { if (!done && first != "") print first }' "$file"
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
