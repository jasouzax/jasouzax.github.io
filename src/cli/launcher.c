/* Enter Electron's Node mode before its platform GUI initialization, preserving arguments and exit status. */
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdio.h>
#include <wchar.h>
#include <wctype.h>

static BOOL WINAPI console_event(DWORD event) {
    return event == CTRL_C_EVENT || event == CTRL_BREAK_EVENT;
}
int main(void) {
    wchar_t folder[32768], runtime[32768], entry[32768], command[32768];
    DWORD length = GetModuleFileNameW(NULL, folder, 32768);
    if (!length || length >= 32768) { fputs("jazu: cannot locate its launcher\n", stderr); return 1; }
    wchar_t *slash = wcsrchr(folder, L'\\');
    if (!slash) return 1;
    *slash = 0;
    if (wcslen(folder) + 64 >= 32768) return 1;
    swprintf(runtime, 32768, L"%ls\\runtime\\jazu-runtime.exe", folder);
    swprintf(entry, 32768, L"%ls\\runtime\\resources\\app\\src\\main.ts", folder);
    const wchar_t *arguments = GetCommandLineW();
    if (*arguments == L'"') { arguments++; while (*arguments && *arguments != L'"') arguments++; if (*arguments) arguments++; }
    else while (*arguments && !iswspace(*arguments)) arguments++;
    while (iswspace(*arguments)) arguments++;
    if (wcslen(runtime) + wcslen(entry) + wcslen(arguments) + 8 >= 32768) { fputs("jazu: arguments exceed the platform limit\n", stderr); return 2; }
    swprintf(command, 32768, L"\"%ls\" \"%ls\" %ls", runtime, entry, arguments);
    SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", L"1");
    SetConsoleCtrlHandler(console_event, TRUE);
    STARTUPINFOW startup = { 0 }; startup.cb = sizeof(startup);
    PROCESS_INFORMATION process = { 0 };
    if (!CreateProcessW(runtime, command, NULL, NULL, TRUE, 0, NULL, NULL, &startup, &process)) {
        fputs("jazu: cannot start Electron; keep the launcher beside its runtime directory\n", stderr); return 1;
    }
    CloseHandle(process.hThread);
    WaitForSingleObject(process.hProcess, INFINITE);
    DWORD code = 1; GetExitCodeProcess(process.hProcess, &code); CloseHandle(process.hProcess);
    return (int)code;
}
#else
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <limits.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif

int main(int argc, char **argv) {
    char executable[PATH_MAX], folder[PATH_MAX], runtime[PATH_MAX], entry[PATH_MAX];
#ifdef __APPLE__
    uint32_t size = sizeof(executable);
    if (_NSGetExecutablePath(executable, &size) || !realpath(executable, folder)) return 1;
#else
    ssize_t size = readlink("/proc/self/exe", executable, sizeof(executable) - 1);
    if (size < 0 || size >= (ssize_t)sizeof(executable) - 1) return 1;
    executable[size] = 0;
    if (!realpath(executable, folder)) return 1;
#endif
    char *slash = strrchr(folder, '/'); if (!slash) return 1; *slash = 0;
#ifdef __APPLE__
    const char *runtime_suffix = "/runtime/jazu-runtime.app/Contents/MacOS/jazu-runtime";
    const char *entry_suffix = "/runtime/jazu-runtime.app/Contents/Resources/app/src/main.ts";
#else
    const char *runtime_suffix = "/runtime/jazu-runtime";
    const char *entry_suffix = "/runtime/resources/app/src/main.ts";
#endif
    if (strlen(folder) + strlen(entry_suffix) >= PATH_MAX || strlen(folder) + strlen(runtime_suffix) >= PATH_MAX) return 1;
    strcpy(runtime, folder); strcat(runtime, runtime_suffix); strcpy(entry, folder); strcat(entry, entry_suffix);
    if (setenv("ELECTRON_RUN_AS_NODE", "1", 1)) return 1;
    char **arguments = calloc((size_t)argc + 2, sizeof(char *)); if (!arguments) return 1;
    arguments[0] = runtime; arguments[1] = entry;
    for (int index = 1; index < argc; index++) arguments[index + 1] = argv[index];
    execv(runtime, arguments);
    fputs("jazu: cannot start Electron; keep the launcher beside its runtime directory\n", stderr);
    free(arguments); return 1;
}
#endif
