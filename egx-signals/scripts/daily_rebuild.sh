#!/usr/bin/env bash
# إعادة بناء الموقع الثابت ونشره على Cloudflare Pages.
# يبني من شموع Yahoo اليومية، يتحقق من الناتج، ثم ينشر. لو أي خطوة فشلت يخرج
# بكود خطأ قبل النشر، فيفضل الموقع المنشور شغال على آخر نسخة سليمة.
set -uo pipefail

# المسار الجذري للمشروع (المجلد الأعلى من scripts/)
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="${CF_PAGES_PROJECT:-egx-signals}"
ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID}"
TOKEN_FILE="${CLOUDFLARE_TOKEN_FILE:-}"
WRANGLER="${WRANGLER:-wrangler}"
BRANCH="${CF_PAGES_BRANCH:-main}"   # لازم يطابق فرع الإنتاج في مشروع Pages
LOG_DIR="${REBUILD_LOG_DIR:-$ROOT/logs}"
mkdir -p "$LOG_DIR" || exit 2
STAMP="$(date -u +%Y-%m-%dT%H-%M-%S)"
LOG="$LOG_DIR/$STAMP.log"
exec >>"$LOG" 2>&1

echo "[$STAMP] rebuild start"
cd "$ROOT" || { echo "RESULT FAILED cannot cd $ROOT"; exit 2; }

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/egx-signals-XXXXXX")" || { echo "RESULT FAILED mktemp"; exit 2; }
trap 'rm -rf "$STAGE"' EXIT

python3 -c "import yfinance, pandas, requests" 2>/dev/null \
  || python3 -m pip install -q -r requirements.txt \
  || { echo "RESULT FAILED dependency install"; exit 2; }

python3 export_static.py --out "$STAGE" || { echo "RESULT FAILED exporter crashed"; exit 3; }

python3 - "$STAGE" <<'PY'
import datetime, json, math, pathlib, sys

stage = pathlib.Path(sys.argv[1])
data_path = stage / "data.json"
data_js_path = stage / "data.js"
index_path = stage / "index.html"

if not data_path.is_file() or not data_js_path.is_file() or not index_path.is_file():
    print("VALIDATE FAIL missing output files (data.json, data.js, or index.html)")
    sys.exit(1)

html = index_path.read_text(encoding="utf-8")
for token in ("__DATA_JSON__", "__DISCLAIMER__", "__GENERATED_AT__"):
    if token in html:
        print(f"VALIDATE FAIL unreplaced template placeholder {token}")
        sys.exit(1)

data_js = data_js_path.read_text(encoding="utf-8")
if not data_js.startswith("window.__DATA__ = "):
    print("VALIDATE FAIL data.js missing window.__DATA__ assignment")
    sys.exit(1)

with data_path.open(encoding="utf-8") as handle:
    d = json.load(handle)

q = d.get("quotes") or []
charts = d.get("charts") or {}
bad = [
    x.get("symbol")
    for x in q
    if not isinstance(x.get("last_close"), (int, float))
    or not math.isfinite(x["last_close"])
    or x["last_close"] <= 0
]
missing_charts = [x.get("symbol") for x in q if x.get("symbol") not in charts]
bar_times = []
for x in q:
    raw_bt = x.get("bar_time")
    if not raw_bt:
        continue
    try:
        dt = datetime.datetime.fromisoformat(str(raw_bt))
    except Exception:
        print(f"VALIDATE FAIL unparseable bar_time for {x.get('symbol')}: {raw_bt!r}")
        sys.exit(1)
    if dt.tzinfo is None:
        print(f"VALIDATE FAIL naive bar_time for {x.get('symbol')}: {raw_bt!r}")
        sys.exit(1)
    bar_times.append(dt.astimezone(datetime.timezone.utc))

if not bar_times:
    print("VALIDATE FAIL no valid bar_time entries")
    sys.exit(1)
nb = max(bar_times)
now = datetime.datetime.now(datetime.timezone.utc)
if len(q) < 30:
    print(f"VALIDATE FAIL only {len(q)} quotes")
    sys.exit(1)
if bad:
    print(f"VALIDATE FAIL invalid prices: {bad[:5]}")
    sys.exit(1)
if missing_charts:
    print(f"VALIDATE FAIL missing charts: {missing_charts[:5]}")
    sys.exit(1)
age_days = (now - nb).total_seconds() / 86400
if age_days > 7:
    print(f"VALIDATE FAIL newest bar {nb.isoformat()} is {age_days:.1f} days old")
    sys.exit(1)
print(f"VALIDATE OK quotes={len(q)} newest_bar={nb.isoformat()} age_days={age_days:.1f} generated_at={d.get('generated_at')}")
PY
[ $? -ne 0 ] && { echo "RESULT FAILED validation"; exit 4; }

# Replace site/ only after validation passes so a bad build never clobbers good output.
# Ensure world-readable permissions since mktemp -d creates 0700.
chmod -R a+rX "$STAGE" || { echo "RESULT FAILED chmod staged site"; exit 4; }
BACKUP="$ROOT/.site.prev.$$"
mkdir -p "$ROOT/site" || { echo "RESULT FAILED mkdir site"; exit 4; }
rm -rf "$BACKUP"
mv "$ROOT/site" "$BACKUP" || { echo "RESULT FAILED backup site"; exit 4; }
if cp -R "$STAGE" "$ROOT/site"; then
  rm -rf "$BACKUP"
else
  rm -rf "$ROOT/site"
  mv "$BACKUP" "$ROOT/site"
  echo "RESULT FAILED promote staged site"
  exit 4
fi

if [ -n "$TOKEN_FILE" ]; then
  [ -r "$TOKEN_FILE" ] || { echo "RESULT FAILED unreadable CLOUDFLARE_TOKEN_FILE"; exit 5; }
  export CLOUDFLARE_API_TOKEN="$(cat "$TOKEN_FILE")"
fi
[ -n "${CLOUDFLARE_API_TOKEN:-}" ] || { echo "RESULT FAILED no Cloudflare token"; exit 5; }
command -v "$WRANGLER" >/dev/null 2>&1 || { echo "RESULT FAILED wrangler not found: $WRANGLER"; exit 6; }
export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"

"$WRANGLER" pages deploy "$ROOT/site" --project-name "$PROJECT" --branch "$BRANCH" --commit-dirty=true \
  || { echo "RESULT FAILED deploy"; exit 6; }

echo "RESULT OK deployed $(date -u +%Y-%m-%dT%H:%M:%SZ)"
exit 0
