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
  # The JSON of the first valid orca-response block. Reads tags as src/response.ts does, so a sample
  # in an attribute, comment, other script or text element does not count.
  # r[i] is the text after one "<": a tag, or a part of one whose attributes contain "<".
  LC_ALL=C awk '
    BEGIN { RS = "<" }
    { r[NR] = $0 }

    # Reads the tag at r[i]. Sets id, and last and rest: the record its ">" is in and the text after it.
    function tag(i,   s, key, value, q, j, p) {
      id = ""; last = i; s = r[i]
      sub(/^\/?[^ \t\r\n\f\/>]*/, "", s)
      for (;;) {
        sub(/^[ \t\r\n\f\/]+/, "", s)
        if (s == "") {
          if (last == NR) return 0
          s = "<" r[++last]
        }
        if (substr(s, 1, 1) == ">") { rest = substr(s, 2); return 1 }
        match(s, /^.[^ \t\r\n\f\/>=]*/)
        key = tolower(substr(s, 1, RLENGTH)); s = substr(s, RLENGTH + 1)
        if (!match(s, /^[ \t\r\n\f]*=[ \t\r\n\f]*/)) continue
        s = substr(s, RLENGTH + 1); q = substr(s, 1, 1); p = 0
        if (q == "\"" || q == "\047") {
          j = last; value = substr(s, 2)
          while (!(p = index(value, q)) && j < NR) value = r[++j]
        }
        if (p) {
          s = substr(value, p + 1); value = j == last ? substr(value, 1, p - 1) : "<"; last = j
        } else {
          match(s, /^[^ \t\r\n\f>]*/)
          value = substr(s, 1, RLENGTH); s = substr(s, RLENGTH + 1)
        }
        if (key == "id" && id == "") id = tolower(value)
      }
    }

    # Shrinks strings to \001 and other values to \002 until one is left.
    function valid(s) {
      if (s ~ /[\001\002]/) return 0
      gsub(/\\(["\\\/bfnrt]|u[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F])/, "e", s)
      gsub(/"[^"\\\001-\037]*"/, "\001", s)
      gsub(/-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?|true|false|null/, "\002", s)
      gsub(/[ \t\r\n]+/, "", s)
      while (gsub(/\[([\001\002](,[\001\002])*)?\]|\{(\001:[\001\002](,\001:[\001\002])*)?\}/, "\002", s)) {}
      return s ~ /^[\001\002]$/
    }

    # Prints the text from the tag just read up to r[end] if it is an answer.
    function answer(end,   s, j) {
      if (id != "orca-response" || last >= end) return 0
      s = rest
      for (j = last + 1; j < end; j++) s = s "<" r[j]
      if (!valid(s)) return 0
      gsub(/^[ \t\r\n]+|[ \t\r\n]+$/, "", s)
      print s
      return 1
    }

    END {
      for (i = 2; i <= NR; i = next_i) {
        next_i = i + 1
        if (r[i] ~ /^!--/) {
          if (index(substr(r[i], 2), "-->")) continue
          for (j = i + 1; j <= NR && !index(r[j], "-->"); j++) {}
          if (j <= NR) next_i = j + 1
          continue
        }
        if (r[i] !~ /^\/?[a-zA-Z]/ || !tag(i)) continue
        next_i = last + 1
        name = tolower(substr(r[i], 1, 9))
        if (!match(name, /^(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)[ \t\r\n\f\/>]/)) continue
        name = substr(name, 1, RLENGTH - 1)
        for (j = next_i; j <= NR; j++)
          if (tolower(substr(r[j], 1, 10)) ~ ("^/" name "[ \t\r\n\f/>]") && index(r[j], ">")) break
        if (j > NR) { if (name == "script") exit; continue }
        next_i = j + 1
        if (name != "script" || id !~ /^orca-response(-history)?$/) continue
        if (answer(j)) exit
        # A damaged block without its end tag runs into the next one.
        for (k = i + 1; k < j; k++)
          if (tolower(substr(r[k], 1, 7)) ~ /^script[ \t\r\n\f\/>]/ && tag(k) && answer(j)) exit
      }
    }' "$file"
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
