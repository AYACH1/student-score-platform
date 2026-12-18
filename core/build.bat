@echo off
rem score-core build script (C11, no third-party dependencies, static link)
rem Usage: build.bat [test] [dll]
setlocal
cd /d "%~dp0"

where gcc >nul 2>nul
if errorlevel 1 (
  echo [score-core] gcc not found in PATH. Install MSYS2 ucrt64 gcc and add it to PATH.
  exit /b 1
)

if not exist bin mkdir bin

echo [score-core] compiling with gcc ...
gcc -std=c11 -O2 -Wall -Wextra -static -o bin\score_core.exe ^
  src\main.c src\util.c src\json.c src\model.c src\crud.c src\stats.c src\csv.c src\selftest.c
if errorlevel 1 (
  echo [score-core] build failed
  exit /b 1
)
echo [score-core] OK: core\bin\score_core.exe

if /I "%~1"=="dll" goto build_dll
if /I "%~2"=="dll" goto build_dll
goto after_dll

:build_dll
echo [score-core] building optional bin\score_core.dll ...
gcc -std=c11 -O2 -Wall -Wextra -shared -static-libgcc -Wl,--export-all-symbols -o bin\score_core.dll ^
  src\util.c src\json.c src\model.c src\crud.c src\stats.c src\csv.c src\selftest.c
if errorlevel 1 (
  echo [score-core] DLL build failed
  exit /b 1
)
echo [score-core] OK: core\bin\score_core.dll

:after_dll
if /I "%~1"=="test" goto run_test
if /I "%~2"=="test" goto run_test
goto done

:run_test
echo [score-core] running selftest ...
bin\score_core.exe selftest
if errorlevel 1 (
  echo [score-core] selftest exited with error
  exit /b 1
)

:done
echo [score-core] done.
endlocal
