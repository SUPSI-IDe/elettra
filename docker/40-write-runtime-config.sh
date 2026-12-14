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

# The deployment supplies its target independently of the widget file.
# Existing development stacks explicitly select the legacy local mode.
mode="$turnstile_mode"
[ "$mode" != local ] || mode=development
target=${ELETTRA_DEPLOYMENT_ENV-}
if [ "$turnstile_mode" = local ] && [ -z "${ELETTRA_DEPLOYMENT_ENV+x}" ]; then
  target=development
fi
[ "$target" != local ] || target=development
if [ -z "$target" ] || [ "$target" != "$mode" ]; then
  echo "TURNSTILE_MODE must match the explicit ELETTRA_DEPLOYMENT_ENV." >&2
  exit 1
fi

case "$turnstile_mode" in
  local|development|staging|production) ;;
  *) echo "TURNSTILE_MODE must explicitly select development, staging or production." >&2; exit 1 ;;
esac
case "$turnstile_site_key" in
  ''|*[!A-Za-z0-9_-]*)
    echo "TURNSTILE_SITE_KEY is missing or contains unsupported characters." >&2
    exit 1
    ;;
esac
case "$turnstile_site_key" in
  1x00000000000000000000AA|2x00000000000000000000AB|1x00000000000000000000BB|2x00000000000000000000BB|3x00000000000000000000FF)
    if [ "$mode" != development ]; then
      echo "Turnstile test sitekeys are forbidden in staging and production." >&2
      exit 1
    fi
    ;;
  *)
    if [ "$mode" = development ]; then
      echo "Local Turnstile mode requires an official test sitekey." >&2
      exit 1
    fi
    ;;
esac

case "${PERSONAL_WORKSPACES_ENABLED:-false}" in
  true) workspace_json=',"PERSONAL_WORKSPACES_ENABLED":true' ;;
  false) workspace_json='' ;;
  *) echo "PERSONAL_WORKSPACES_ENABLED must be true or false." >&2; exit 1 ;;
esac

if [ "${1:-}" = --check ]; then
  echo "Frontend deployment configuration valid."
  exit 0
fi

umask 022
printf '{"CARTO_API_KEY":"%s","TURNSTILE_MODE":"%s","TURNSTILE_SITE_KEY":"%s"%s}\n' \
  "$carto_api_key" "$turnstile_mode" "$turnstile_site_key" "$workspace_json" > "$runtime_config_path"
