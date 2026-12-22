#!/bin/sh
set -eu

if [ ! -f "/workspace/functions/lib/index.js" ]; then
  echo "ERROR: /workspace/functions/lib/index.js not found. Run 'npm --prefix functions run build' on the host first." >&2
  exit 1
fi

EMULATOR_ROOT="/tmp/rm-emulator"
rm -rf "$EMULATOR_ROOT"
mkdir -p "$EMULATOR_ROOT/functions"

cp /workspace/firestore.rules "$EMULATOR_ROOT/firestore.rules"
cp /workspace/firestore.indexes.json "$EMULATOR_ROOT/firestore.indexes.json"
cp /workspace/functions/package.json "$EMULATOR_ROOT/functions/package.json"
cp -R /workspace/functions/lib "$EMULATOR_ROOT/functions/lib"
ln -s /opt/functions-deps/node_modules "$EMULATOR_ROOT/functions/node_modules"

# Bind 0.0.0.0 inside the isolated container namespace; docker-compose binds strictly to 127.0.0.1 on the host
cat > "$EMULATOR_ROOT/firebase.json" <<'EOF'
{
  "firestore": {
    "rules": "firestore.rules",
    "indexes": "firestore.indexes.json"
  },
  "functions": {
    "source": "functions",
    "runtime": "nodejs22"
  },
  "emulators": {
    "hub": {
      "host": "0.0.0.0",
      "port": 4400
    },
    "logging": {
      "host": "0.0.0.0",
      "port": 4500
    },
    "ui": {
      "enabled": true,
      "host": "0.0.0.0",
      "port": 4000
    },
    "auth": {
      "host": "0.0.0.0",
      "port": 9099
    },
    "firestore": {
      "host": "0.0.0.0",
      "port": 8080,
      "websocketPort": 9150
    },
    "functions": {
      "host": "0.0.0.0",
      "port": 5001
    },
    "singleProjectMode": true
  }
}
EOF

cd "$EMULATOR_ROOT"
exec firebase emulators:start \
  --config "$EMULATOR_ROOT/firebase.json" \
  --project "${FIREBASE_EMULATOR_PROJECT_ID:-demo-rozdelmudro}" \
  --only auth,firestore,functions
