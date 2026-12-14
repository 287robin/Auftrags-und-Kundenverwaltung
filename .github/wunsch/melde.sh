#!/usr/bin/env bash
# Meldet ein Ergebnis des Workflows an die Edge Function "wunsch-steuerung";
# die schickt daraufhin die nächste Telegram-Nachricht.
#
#   bash .github/wunsch/melde.sh <art> [name=text …] [name:=json …] [name@=datei …]
#
# name@=datei liest den Text aus einer Datei, etwa ein Bild als Base64: zu groß
# für eine Kommandozeile.
#
# Braucht WUNSCH, LAUF, WUNSCH_URL und WUNSCH_RUECKMELDUNG in der Umgebung.
set -euo pipefail

art="$1"
shift
argumente=(--arg art "$art" --arg wunsch "$WUNSCH" --arg link "$LAUF")
filter='{art: $art, wunsch: $wunsch, link: $link}'
i=0
for paar in "$@"; do
  i=$((i + 1))
  name="${paar%%=*}"
  wert="${paar#*=}"
  if [[ "$name" == *: ]]; then
    argumente+=(--arg "n$i" "${name%:}" --argjson "w$i" "$wert")
  elif [[ "$name" == *@ ]]; then
    argumente+=(--arg "n$i" "${name%@}" --rawfile "w$i" "$wert")
  else
    argumente+=(--arg "n$i" "$name" --arg "w$i" "$wert")
  fi
  filter="$filter + {(\$n$i): \$w$i}"
done

jq -n "${argumente[@]}" "$filter" |
  curl -fsS --retry 3 --retry-all-errors -X POST "$WUNSCH_URL/functions/v1/wunsch-steuerung" \
    -H 'Content-Type: application/json' \
    -H "x-wunsch-geheimnis: $WUNSCH_RUECKMELDUNG" \
    --data-binary @-
