/* ConPTY host. Separate synchronous input/output threads avoid the pipe deadlock described at
 * https://learn.microsoft.com/windows/console/creating-a-pseudoconsole-session .
 * stdin: type byte + uint32 little-endian length + payload (I=input, R=uint16 cols/rows).
 * stdout: raw UTF-8 terminal bytes. A kill-on-close job owns the entire shell process tree. */
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#ifndef WINVER
#define WINVER 0x0A00
#endif
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>

typedef struct {
    HANDLE input, output, job;
    HPCON console;
    SRWLOCK console_lock;
    volatile LONG closing;
} state_t;

static int read_exact(HANDLE pipe, void *buffer, DWORD length) {
    DWORD read, offset = 0;
    while (offset < length) {
        OVERLAPPED operation = {0}; operation.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
        if (!operation.hEvent) return 0;
        BOOL okay = ReadFile(pipe, (char *)buffer + offset, length - offset, &read, &operation);
        if (!okay && GetLastError() == ERROR_IO_PENDING) okay = GetOverlappedResult(pipe, &operation, &read, TRUE);
        if (!okay && GetLastError() == ERROR_MORE_DATA && read) okay = TRUE;
        CloseHandle(operation.hEvent);
        if (!okay || !read) return 0;
        offset += read;
    }
    return 1;
}
static int write_all(HANDLE pipe, const void *buffer, DWORD length) {
    DWORD written, offset = 0;
    while (offset < length) {
        OVERLAPPED operation = {0}; operation.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
        if (!operation.hEvent) return 0;
        BOOL okay = WriteFile(pipe, (const char *)buffer + offset, length - offset, &written, &operation);
        if (!okay && GetLastError() == ERROR_IO_PENDING) okay = GetOverlappedResult(pipe, &operation, &written, TRUE);
        CloseHandle(operation.hEvent);
        if (!okay || !written) return 0;
        offset += written;
    }
    return 1;
}
static DWORD WINAPI input_thread(void *argument) {
    state_t *state = argument;
    unsigned char header[5], data[65536];
    HANDLE source = GetStdHandle(STD_INPUT_HANDLE);
    while (!InterlockedCompareExchange(&state->closing, 0, 0) && read_exact(source, header, 5)) {
        uint32_t length = (uint32_t)header[1] | (uint32_t)header[2] << 8 | (uint32_t)header[3] << 16 | (uint32_t)header[4] << 24;
        if (length > sizeof(data) || !read_exact(source, data, length)) break;
        if (header[0] == 'I') {
            if (!write_all(state->input, data, length)) break;
        } else if (header[0] == 'R' && length == 4) {
            COORD size = {(SHORT)(data[0] | data[1] << 8), (SHORT)(data[2] | data[3] << 8)};
            if (size.X < 1 || size.X > 500 || size.Y < 1 || size.Y > 500) break;
            AcquireSRWLockShared(&state->console_lock);
            if (state->console) ResizePseudoConsole(state->console, size);
            ReleaseSRWLockShared(&state->console_lock);
        } else break;
    }
    if (!InterlockedCompareExchange(&state->closing, 0, 0)) TerminateJobObject(state->job, 0);
    return 0;
}
static DWORD WINAPI output_thread(void *argument) {
    state_t *state = argument;
    char data[16384]; DWORD read;
    while (ReadFile(state->output, data, sizeof(data), &read, NULL) && read) {
        if (!write_all(GetStdHandle(STD_OUTPUT_HANDLE), data, read)) {TerminateJobObject(state->job, 0); break;}
    }
    return 0;
}
/* Quote each Unicode argument using the Windows CRT rules, without invoking a command shell. */
static wchar_t *command_line(int argc, wchar_t **argv) {
    const wchar_t *name = wcsrchr(argv[3], L'\\');
    name = name ? name + 1 : argv[3];
    if (argc == 8 && !_wcsicmp(name, L"cmd.exe") && !_wcsicmp(argv[4], L"/d") && !_wcsicmp(argv[5], L"/s") && !_wcsicmp(argv[6], L"/c")) {
        size_t length = wcslen(argv[3]) + wcslen(argv[7]) + 24;
        if (length > 32767) return NULL;
        wchar_t *line = HeapAlloc(GetProcessHeap(), 0, length * sizeof(wchar_t));
        if (line) swprintf(line, length, L"\"%ls\" /d /s /c \"%ls\"", argv[3], argv[7]);
        return line;
    }
    size_t length = 1;
    for (int i = 3; i < argc; i++) {
        size_t size = wcslen(argv[i]);
        if (size > 16000 || length + size * 2 + 3 > 32767) return NULL;
        length += size * 2 + 3;
    }
    wchar_t *line = HeapAlloc(GetProcessHeap(), 0, length * sizeof(wchar_t));
    if (!line) return NULL;
    wchar_t *out = line;
    for (int i = 3; i < argc; i++) {
        if (i > 3) *out++ = L' ';
        *out++ = L'"';
        size_t slashes = 0;
        for (const wchar_t *p = argv[i]; ; p++) {
            if (*p == L'\\') { slashes++; continue; }
            size_t count = (*p == L'"' || !*p) ? slashes * 2 : slashes;
            while (count--) *out++ = L'\\';
            slashes = 0;
            if (!*p) break;
            if (*p == L'"') *out++ = L'\\';
            *out++ = *p;
        }
        *out++ = L'"';
    }
    *out = 0;
    return line;
}
int wmain(int argc, wchar_t **argv) {
    if (argc < 4) return 2;
    int cols = _wtoi(argv[1]), rows = _wtoi(argv[2]);
    if (cols < 1 || cols > 500 || rows < 1 || rows > 500 || wcschr(argv[3], L'"')) return 2;
    state_t state = {0}; InitializeSRWLock(&state.console_lock);
    HANDLE input_read = NULL, output_write = NULL, reader = NULL, writer = NULL;
    STARTUPINFOEXW startup = {0}; PROCESS_INFORMATION process = {0}; SIZE_T bytes = 0;
    DWORD code = 127; BOOL attributes_initialized = FALSE, resumed = FALSE;
    if (!CreatePipe(&input_read, &state.input, NULL, 0) || !CreatePipe(&state.output, &output_write, NULL, 0)) goto cleanup;
    if (FAILED(CreatePseudoConsole((COORD){(SHORT)cols, (SHORT)rows}, input_read, output_write, 0, &state.console))) goto cleanup;
    state.job = CreateJobObjectW(NULL, NULL);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0}; limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!state.job || !SetInformationJobObject(state.job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) goto cleanup;
    InitializeProcThreadAttributeList(NULL, 1, 0, &bytes);
    startup.lpAttributeList = HeapAlloc(GetProcessHeap(), 0, bytes);
    if (!startup.lpAttributeList || !InitializeProcThreadAttributeList(startup.lpAttributeList, 1, 0, &bytes)) goto cleanup;
    attributes_initialized = TRUE;
    if (!UpdateProcThreadAttribute(startup.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, state.console, sizeof(state.console), NULL, NULL)) goto cleanup;
    startup.StartupInfo.cb = sizeof(startup);
    wchar_t *line = command_line(argc, argv);
    if (!line) goto cleanup;
    // Redirected parent standard handles otherwise compete with the ConPTY transport.
    // NULL lets Windows supply handles belonging to the child's pseudoconsole.
    HANDLE standard_input = GetStdHandle(STD_INPUT_HANDLE), standard_output = GetStdHandle(STD_OUTPUT_HANDLE), standard_error = GetStdHandle(STD_ERROR_HANDLE);
    SetStdHandle(STD_INPUT_HANDLE, NULL); SetStdHandle(STD_OUTPUT_HANDLE, NULL); SetStdHandle(STD_ERROR_HANDLE, NULL);
    BOOL created = CreateProcessW(argv[3], line, NULL, NULL, FALSE, EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT, NULL, NULL, &startup.StartupInfo, &process);
    SetStdHandle(STD_INPUT_HANDLE, standard_input); SetStdHandle(STD_OUTPUT_HANDLE, standard_output); SetStdHandle(STD_ERROR_HANDLE, standard_error);
    HeapFree(GetProcessHeap(), 0, line);
    if (!created) goto cleanup;
    if (!AssignProcessToJobObject(state.job, process.hProcess)) {TerminateProcess(process.hProcess, 127); goto cleanup;}
    CloseHandle(input_read); input_read = NULL; CloseHandle(output_write); output_write = NULL;
    reader = CreateThread(NULL, 0, output_thread, &state, 0, NULL);
    writer = CreateThread(NULL, 0, input_thread, &state, 0, NULL);
    if (!reader || !writer) {TerminateJobObject(state.job, 127); goto cleanup;}
    if (ResumeThread(process.hThread) == (DWORD)-1) {TerminateJobObject(state.job, 127); goto cleanup;}
    resumed = TRUE;
    WaitForSingleObject(process.hProcess, INFINITE);
    GetExitCodeProcess(process.hProcess, &code);
cleanup:
    InterlockedExchange(&state.closing, 1);
    if (writer) {CancelIoEx(GetStdHandle(STD_INPUT_HANDLE), NULL); CancelSynchronousIo(writer); WaitForSingleObject(writer, 2000); CloseHandle(writer);}
    if (state.job) {CloseHandle(state.job); state.job = NULL;}
    AcquireSRWLockExclusive(&state.console_lock);
    HPCON console = state.console; state.console = NULL;
    ReleaseSRWLockExclusive(&state.console_lock);
    if (console) ClosePseudoConsole(console);
    if (input_read) CloseHandle(input_read);
    if (output_write) CloseHandle(output_write);
    if (state.input) CloseHandle(state.input);
    if (reader) {WaitForSingleObject(reader, INFINITE); CloseHandle(reader);}
    if (state.output) CloseHandle(state.output);
    if (process.hThread) CloseHandle(process.hThread);
    if (process.hProcess) CloseHandle(process.hProcess);
    if (startup.lpAttributeList) {if(attributes_initialized)DeleteProcThreadAttributeList(startup.lpAttributeList); HeapFree(GetProcessHeap(), 0, startup.lpAttributeList);}
    if (!resumed) fprintf(stderr, "Windows terminal setup failed\n");
    return (int)code;
}
