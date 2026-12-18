# score-core Makefile（等价于 build.bat；Windows 下可用 MSYS2 make / mingw32-make 执行）
# 目标：all(默认) / dll / test / clean

CC ?= gcc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra
LDFLAGS ?= -static

SRC := src/util.c src/json.c src/model.c src/crud.c src/stats.c src/csv.c src/selftest.c
EXE_SRC := src/main.c $(SRC)
DLL_SRC := $(SRC)

BIN_DIR := bin
EXE := $(BIN_DIR)/score_core.exe
DLL := $(BIN_DIR)/score_core.dll

.PHONY: all exe dll test clean

all: exe

exe: $(EXE)

$(EXE): $(EXE_SRC) src/util.h src/json.h src/model.h src/crud.h src/stats.h src/csv.h src/selftest.h
	@mkdir -p $(BIN_DIR)
	$(CC) $(CFLAGS) $(LDFLAGS) -o $@ $(EXE_SRC)

dll: $(DLL)

$(DLL): $(DLL_SRC) src/util.h src/json.h src/model.h src/crud.h src/stats.h src/csv.h src/selftest.h
	@mkdir -p $(BIN_DIR)
	$(CC) $(CFLAGS) -shared -static-libgcc -Wl,--export-all-symbols -o $@ $(DLL_SRC)

test: exe
	./$(EXE) selftest

clean:
	rm -rf $(BIN_DIR)
