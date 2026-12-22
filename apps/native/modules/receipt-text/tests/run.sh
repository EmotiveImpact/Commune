#!/bin/sh
# Reads receipt photos on a Mac with the phone's own reader, to check what
# Apple's text reader makes of them without building the app.
#
#   modules/receipt-text/tests/run.sh photo1.jpg photo2.jpg > seen.json
#
# Needs the Swift compiler (Xcode or its command line tools). The JSON it
# prints is what the app's `read` returns for each photo: feed it to
# readReceiptText in src/lib/receiptText.ts to see what Commune would fill in.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
swiftc -O -o "$build/read-receipts" "$here/../ios/ReceiptReader.swift" "$here/main.swift"
"$build/read-receipts" "$@"
