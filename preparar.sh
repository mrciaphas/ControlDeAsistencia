#!/usr/bin/env bash
# Solo la primera vez: crea los usuarios de MongoDB, backend/.env, datos de ejemplo y CREDENCIALES.txt

cd "$(dirname "$0")" || exit 1

mkdir -p servidor-db/datos servidor-db/logs

if ! ss -tln | grep -q ":27018 "; then
    echo "Iniciando servidor MongoDB en el puerto 27018..."
    if command -v gnome-terminal >/dev/null 2>&1; then
      gnome-terminal --title="MongoDB (puerto 27018)" -- bash -c 'echo "Servidor MongoDB de la practica, puerto 27018. No cierres esta ventana; para apagarlo presiona Ctrl+C."; mongod --config servidor-db/mongod.cfg; exec bash'
    elif command -v x-terminal-emulator >/dev/null 2>&1; then
      x-terminal-emulator -T "MongoDB (puerto 27018)" -e bash -c 'echo "Servidor MongoDB de la practica, puerto 27018. No cierres esta ventana; para apagarlo presiona Ctrl+C."; mongod --config servidor-db/mongod.cfg; exec bash'
    else
      mongod --config servidor-db/mongod.cfg --fork --logpath servidor-db/logs/mongod.log
    fi
    sleep 2
fi

node backend/scripts/preparar.js

read -rp "Presiona Enter para continuar..."