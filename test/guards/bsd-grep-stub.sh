#!/usr/bin/env bash
REAL="$BSD_REAL_GREP"
opts=(); files=(); pat_seen=0; rec=0; plain=0; binskip=0; i=0
args=("$@")
while [ $i -lt $# ]; do
  a="${args[$i]}"
  case "$a" in
    -e|-f) opts+=("$a" "${args[$((i+1))]}"); pat_seen=1; i=$((i+2)); continue ;;
    --) ;;
    -*) opts+=("$a")
        case "$a" in --*) ;; *)
          case "$a" in *r*|*R*) rec=1 ;; esac
          case "$a" in *[lqcL]*) plain=1 ;; esac
          case "$a" in *I*) binskip=1 ;; esac
          case "$a" in *a*) plain=1 ;; esac
        esac ;;
    *) if [ $pat_seen -eq 0 ]; then opts+=("$a"); pat_seen=1; else files+=("$a"); fi ;;
  esac
  i=$((i+1))
done
if [ ${#files[@]} -eq 0 ]; then exec "$REAL" "$@"; fi
if [ $plain -eq 1 ] && [ $binskip -eq 0 ]; then exec "$REAL" -a "$@"; fi
list=()
for f in "${files[@]}"; do
  if [ -d "$f" ]; then while IFS= read -r x; do list+=("$x"); done < <(find "$f" -type f | LC_ALL=C sort); else list+=("$f"); fi
done
H=""; if [ ${#list[@]} -gt 1 ] || [ $rec -eq 1 ]; then H="-H"; fi
status=1
for f in "${list[@]}"; do
  if [ $binskip -eq 0 ] && ! tr -d '\000' < "$f" | cmp -s - "$f"; then
    if "$REAL" -a -q "${opts[@]}" "$f" 2>/dev/null; then echo "Binary file $f matches"; status=0; fi
  else
    if [ $binskip -eq 1 ]; then "$REAL" $H "${opts[@]}" "$f" 2>/dev/null && status=0
    else "$REAL" $H "${opts[@]}" "$f" 2>/dev/null && status=0; fi
  fi
done
exit $status
