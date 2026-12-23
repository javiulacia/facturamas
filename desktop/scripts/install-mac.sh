#!/bin/bash
# Keep the signed app installed until the complete replacement is verified.
set -euo pipefail
cd "$(dirname "$0")/.."
source_app="${MAC_APP_PATH:-${MAC_OUT_DIR:-$PWD/out}/Facturamas-darwin-arm64/Facturamas.app}"
installed=/Applications/Facturamas.app

check_idle() {
  local status=0
  /usr/bin/pgrep -x Facturamas >/dev/null || status=$?
  if [[ "$status" != 1 ]]; then
    echo "Cierra Facturamas y vuelve a intentarlo. No se ha sustituido la aplicación." >&2
    exit 1
  fi
}

verify_bundle() {
  [[ -d "$1" && ! -L "$1" ]]
  [[ "$(/usr/bin/plutil -extract CFBundleIdentifier raw "$1/Contents/Info.plist")" == com.deepcom.facturamas ]]
  /usr/bin/codesign --verify --deep --strict "$1"
}

check_idle
verify_bundle "$source_app"
expected="$(node -p "require('./package.json').version")"
[[ "$(/usr/bin/plutil -extract CFBundleShortVersionString raw "$source_app/Contents/Info.plist")" == "$expected" ]]
[[ ! -L "$installed" ]]
if [[ -e "$installed" ]]; then verify_bundle "$installed"; fi

mkdir -p out
stage="$(mktemp -d "$PWD/out/install.XXXXXXXX")"
candidate="$stage/Facturamas.app"
/usr/bin/ditto "$source_app" "$candidate"
verify_bundle "$candidate"
check_idle
if [[ -e "$installed" ]]; then
  # The operation fails safely on different volumes or without write permission.
  /usr/bin/swift -e 'import Darwin
    if renamex_np(CommandLine.arguments[1], CommandLine.arguments[2], UInt32(RENAME_SWAP)) != 0 {
      perror("No se pudo intercambiar la versión instalada con la nueva")
      exit(1)
    }' "$installed" "$candidate"
  echo "Versión anterior conservada en $candidate"
else
  mv -n "$candidate" "$installed"
  rmdir "$stage"
fi
verify_bundle "$installed"
for item in app.asar app.asar.unpacked/bin/facturamas-backend app.asar.unpacked/bin/facturamas-assistant \
  app.asar.unpacked/bin/facturamas-hacienda app.asar.unpacked/bin/mongodb/mongod; do
  cmp "$source_app/Contents/Resources/$item" "$installed/Contents/Resources/$item"
done
echo "Facturamas $expected instalada y verificada en $installed"
