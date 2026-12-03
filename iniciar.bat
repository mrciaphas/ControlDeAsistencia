@echo off
rem Arranca la practica: servidor MongoDB + API/pagina + dashboard de consumo.
cd /d "%~dp0"
if not exist backend\.env (
  echo Falta backend\.env. Corre primero preparar.bat
  pause
  exit /b 1
)
if not exist servidor-db\datos mkdir servidor-db\datos
if not exist servidor-db\logs mkdir servidor-db\logs
netstat -ano | findstr ":27018 " | findstr LISTENING >nul || start "MongoDB (puerto 27018)" cmd /c "echo Servidor MongoDB de la practica, puerto 27018. No cierres esta ventana; para apagarlo presiona Ctrl+C. & mongod --config servidor-db\mongod.cfg"
start "" cmd /c "timeout /t 4 >nul & start http://127.0.0.1:3001"
title API Control de asistencia (Ctrl+C para detener)
node backend\server.js
pause
