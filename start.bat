@echo off
if not exist node_modules (
    echo Устанавливаю зависимости...
    call npm install
)
start /b cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:3000"
npm run dev
pause
