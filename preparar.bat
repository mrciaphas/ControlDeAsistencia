@echo off
rem Solo la primera vez: crea los usuarios de MongoDB, backend\.env, datos de ejemplo y CREDENCIALES.txt
cd /d "%~dp0"
if not exist servidor-db\datos mkdir servidor-db\datos
if not exist servidor-db\logs mkdir servidor-db\logs
netstat -ano | findstr ":27018 " | findstr LISTENING >nul || start "MongoDB (puerto 27018)" cmd /c "echo Servidor MongoDB de la practica, puerto 27018. No cierres esta ventana; para apagarlo presiona Ctrl+C. & mongod --config servidor-db\mongod.cfg"
node backend\scripts\preparar.js
pause
