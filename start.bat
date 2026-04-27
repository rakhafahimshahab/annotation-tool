@echo off
echo Starting annotation server on :8002 ...
start "annotation-server" cmd /k "cd /d %~dp0server && uvicorn main:app --reload --port 8002"
timeout /t 2 >nul
echo Starting annotation client on :5173 ...
start "annotation-client" cmd /k "cd /d %~dp0client && npm run dev"
echo.
echo Open http://localhost:5173
