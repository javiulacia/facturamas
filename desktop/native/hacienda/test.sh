#!/bin/bash
# Test-only identities. Do not query or change the user's keychain.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/fm-hacienda-tests.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
cd "$work"
cat > test.cnf <<'CONFIG'
oid_section=names
[names]
orgID=2.5.4.97
[req]
distinguished_name=nameset
prompt=no
[nameset]
C=ES
O=Estudio Ficticio SL
orgID=VATES-B00000000
CN=00000000T PRUEBA FICTICIA (R: B00000000)
serialNumber=IDCES-00000000T
givenName=Prueba
surname=Ficticia
CONFIG

/usr/bin/openssl req -x509 -newkey rsa:2048 -config test.cnf -nodes -days 1 -keyout test.key -out test.pem 2> openssl.log
printf '%s\n' 'solo-prueba' | /usr/bin/openssl pkcs12 -export -in test.pem -inkey test.key -passout stdin -out prueba.pfx
printf '%s\n' 'solo-prueba' | /usr/bin/openssl pkcs12 -export -in test.pem -nokeys -passout stdin -out sin-clave.p12
/usr/bin/openssl req -x509 -newkey rsa:2048 -config test.cnf -nodes -days 1 -keyout other.key -outform DER -out other.der 2>> openssl.log

xcrun swiftc -parse-as-library -target arm64-apple-macosx14.0 -warnings-as-errors \
    -module-cache-path "$work/cache" -D TESTING "$here"/*.swift -o "$work/tests"
./tests
