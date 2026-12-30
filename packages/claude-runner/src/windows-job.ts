import { spawn } from "@dodd/core-lib/child-process";
import { statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, resolve } from "node:path";
import { windowsPowerShell } from "@dodd/core-lib/program-paths";

// Keep the job handle in a separate process so it can terminate the job even
// when the scheduler itself exits. EOF on stdin is the cancellation signal.
// The helper must receive an acknowledgement of readiness before creating a root.
// Starting the root suspended lets us assign it before it can spawn anything.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
trap { exit 125 }
if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { exit 125 }
$spec = [Console]::In.ReadLine()
if ($null -eq $spec) { exit 125 }
$spec = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($spec)) | ConvertFrom-Json
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class DoddJob {
    [StructLayout(LayoutKind.Sequential)]
    struct Startup {
        public int Size;
        public IntPtr Reserved, Desktop, Title;
        public int X, Y, XSize, YSize, XChars, YChars, Fill, Flags;
        public short ShowWindow, Reserved2Count;
        public IntPtr Reserved2, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Security {
        public int Size;
        public IntPtr Descriptor;
        public int Inherit;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {
        public long TotalUser, TotalKernel, PeriodUser, PeriodKernel;
        public uint Faults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits {
        public BasicLimits Basic;
        public ulong Reads, Writes, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("kernel32", SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr attributes, IntPtr name);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits limits, int size);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting accounting, int size, IntPtr written);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string file, StringBuilder command, IntPtr processAttributes,
        IntPtr threadAttributes, bool inherit, uint flags, IntPtr env, string directory,
        ref Startup startup, out ProcessInfo process);
    [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFile(string file, uint access, uint share, ref Security attributes,
        uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32", SetLastError = true)]
    static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32", SetLastError = true)]
    static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr process, out int code);
    [DllImport("kernel32", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32")]
    static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32")]
    static extern bool CloseHandle(IntPtr handle);

    static void Check(bool ok) {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    public static bool Ready { get; private set; }

    static void Send(byte marker) {
        using (var stdout = Console.OpenStandardOutput()) { stdout.WriteByte(marker); stdout.Flush(); }
    }

    public static int Run(string file, string command, string environment, string directory) {
        var job = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
        Check(job != IntPtr.Zero);
        var process = new ProcessInfo();
        var input = IntPtr.Zero;
        var env = IntPtr.Zero;
        var assigned = false;
        try {
            env = Marshal.StringToHGlobalUni(environment);
            var limits = new ExtendedLimits();
            limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            Check(SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)));
            var security = new Security { Size = Marshal.SizeOf(typeof(Security)), Inherit = 1 };
            input = CreateFile("NUL", 0x80000000, 3, ref security, 3, 0, IntPtr.Zero);
            Check(input != new IntPtr(-1));
            var startup = new Startup {
                Size = Marshal.SizeOf(typeof(Startup)), Flags = 0x100, // STARTF_USESTDHANDLES
                Input = input, Output = GetStdHandle(-11), Error = GetStdHandle(-12)
            };
            Check(SetHandleInformation(startup.Output, 1, 1));
            Check(SetHandleInformation(startup.Error, 1, 1));
            Ready = true;
            Send(1);
            if (Console.In.Read() != '1') return 125;
            var cancelled = new ManualResetEvent(false);
            // Read through Console.In, which already holds the pipe used for the spec.
            new Thread(() => { try { Console.In.Read(); } finally { cancelled.Set(); } }) { IsBackground = true }.Start();
            if (cancelled.WaitOne(0)) return 1;
            // CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW
            if (!CreateProcess(file, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, true,
                0x08000404, env, String.IsNullOrEmpty(directory) ? null : directory, ref startup, out process)) {
                var error = Marshal.GetLastWin32Error();
                Send(3); // The command could not start. The Job Object is usable.
                throw new Win32Exception(error);
            }
            Check(AssignProcessToJobObject(job, process.Process));
            assigned = true;
            Send(2);
            Check(ResumeThread(process.Thread) != uint.MaxValue);
            int code = 1;
            for (;;) {
                if (process.Process != IntPtr.Zero && WaitForSingleObject(process.Process, 0) == 0) {
                    Check(GetExitCodeProcess(process.Process, out code));
                    CloseHandle(process.Process);
                    process.Process = IntPtr.Zero;
                }
                Accounting accounting;
                Check(QueryInformationJobObject(job, 1, out accounting, Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero));
                if (accounting.ActiveProcesses == 0 && process.Process == IntPtr.Zero) return code;
                if (cancelled.WaitOne(15)) {
                    Check(TerminateJobObject(job, 1));
                    Thread.Sleep(10);
                }
            }
        } finally {
            if (!assigned && process.Process != IntPtr.Zero) TerminateProcess(process.Process, 1);
            if (process.Thread != IntPtr.Zero) CloseHandle(process.Thread);
            if (process.Process != IntPtr.Zero) CloseHandle(process.Process);
            if (input != IntPtr.Zero && input != new IntPtr(-1)) CloseHandle(input);
            Marshal.FreeHGlobal(env);
            CloseHandle(job);
        }
    }
}
'@
try {
    $environment = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($spec.env))
    exit [DoddJob]::Run($spec.file, $spec.command, $environment, $spec.cwd)
} catch {
    if (-not [DoddJob]::Ready) { exit 125 }
    [Console]::Error.WriteLine("[spawn error] " + $_.Exception.GetBaseException().Message)
    exit 1
}
`;
const encodedScript = Buffer.from(script, "utf16le").toString("base64");

const quote = (arg: string) => '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, "$&$&") + '"';

/** A name alone comes from PATH's absolute folders, never from `cwd`: that can be somebody else's repository. A path counts from `cwd`. */
export function findExecutable(bin: string, cwd: string, env: NodeJS.ProcessEnv): string {
  const isPath = /[\\/:]/.test(bin);
  const pathKey = Object.keys(env).sort().find((key) => key.toLowerCase() === "path");
  const searchPath = (pathKey ? env[pathKey] : process.env.PATH) ?? "";
  const dirs = isPath ? [cwd] : searchPath.split(delimiter).map((dir) => dir.replace(/^"(.*)"$/, "$1")).filter((dir) => isAbsolute(dir));
  for (const dir of dirs) {
    const file = resolve(cwd, dir, bin);
    const candidates = /\.[^\\/]+$/.test(file) ? [file, file + ".com", file + ".exe"] : [file + ".com", file + ".exe"];
    for (const candidate of candidates) {
      if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
    }
  }
  return resolve(isPath ? cwd : dirname(process.execPath), bin); // CreateProcess reports the usual spawn error.
}

export function spawnWindowsJob(bin: string, args: string[], cwd: string | undefined, env: NodeJS.ProcessEnv) {
  const file = findExecutable(bin, cwd ?? process.cwd(), env);
  const block = Object.keys(env).sort().filter((key, i, keys) =>
    env[key] !== undefined && keys.findIndex((k) => k.toUpperCase() === key.toUpperCase()) === i,
  ).map((key) => key + "=" + env[key]).join("\0") + "\0\0";
  const spec = { file, cwd, command: [bin, ...args].map(quote).join(" "), env: Buffer.from(block, "utf16le").toString("base64") };
  const child = spawn(windowsPowerShell(), ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
    windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.on("error", () => {}); // Setup can fail before the launcher reads the spec.
  child.stdin.write(Buffer.from(JSON.stringify(spec), "utf8").toString("base64") + "\n");
  return child;
}
