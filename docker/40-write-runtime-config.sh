#!/bin/sh
set -eu

runtime_config_path="${RUNTIME_CONFIG_PATH:-/usr/share/nginx/html/elettra/runtime-config.json}"
carto_api_key="${CARTO_API_KEY:-}"
turnstile_mode="${TURNSTILE_MODE:-}"
turnstile_site_key="${TURNSTILE_SITE_KEY:-}"

if [ -z "$carto_api_key" ]; then
  echo "CARTO_API_KEY is required." >&2
  exit 1
fi

case "$carto_api_key" in
  *[!A-Za-z0-9._~-]*)
    echo "CARTO_API_KEY contains unsupported characters." >&2
    exit 1
    ;;
esac

# Optional until the authentication forms are connected. If configured, require
# a complete pair and validate it before writing public JSON. Never read or
# publish TURNSTILE_SECRET_KEY here.
if [ -n "$turnstile_mode$turnstile_site_key" ]; then
  case "$turnstile_mode" in
    local|staging|production) ;;
    *) echo "TURNSTILE_MODE must be local, staging or production." >&2; exit 1 ;;
  esac
  case "$turnstile_site_key" in
    ''|*[!A-Za-z0-9_-]*)
      echo "TURNSTILE_SITE_KEY is missing or contains unsupported characters." >&2
      exit 1
      ;;
  esac
  case "$turnstile_site_key" in
    1x00000000000000000000AA|2x00000000000000000000AB|1x00000000000000000000BB|2x00000000000000000000BB|3x00000000000000000000FF)
      if [ "$turnstile_mode" != local ]; then
        echo "Turnstile test sitekeys are forbidden in staging and production." >&2
        exit 1
      fi
      ;;
    *)
      if [ "$turnstile_mode" = local ]; then
        echo "Local Turnstile mode requires an official test sitekey." >&2
        exit 1
      fi
      ;;
  esac
fi

umask 022
if [ -n "$turnstile_mode" ]; then
  printf '{"CARTO_API_KEY":"%s","TURNSTILE_MODE":"%s","TURNSTILE_SITE_KEY":"%s"}\n' \
    "$carto_api_key" "$turnstile_mode" "$turnstile_site_key" > "$runtime_config_path"
else
  printf '{"CARTO_API_KEY":"%s"}\n' "$carto_api_key" > "$runtime_config_path"
fi
