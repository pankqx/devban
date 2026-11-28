#!/bin/bash
# Usage: tools/shell-eval.sh 'return global.display.list_all_windows().length'
rm -f /tmp/devban-out.txt
printf '%s' "$1" > /tmp/devban-cmd.js
chmod 666 /tmp/devban-cmd.js
for i in $(seq 1 ${2:-100}); do
  if [ -f /tmp/devban-out.txt ]; then cat /tmp/devban-out.txt; echo; exit 0; fi
  sleep 0.1
done
echo "TIMEOUT waiting for shell"; exit 1
