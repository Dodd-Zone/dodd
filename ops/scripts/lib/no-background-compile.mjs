// The first import of versions.mjs and upgrade.mjs: the command runs without V8's background compile threads, so
// that it always ends. update.mjs has a copy of its own, because the dashboard starts it from outside the core.
//
// Node waits for those threads when a process ends. One that needs a garbage collection waits for the main thread
// at that moment, and then neither goes on: the result is printed and the process never ends (nodejs/node#54918,
// seen on Linux on a busy machine). These two options compile on the main thread instead. V8 reads them only when it
// starts, and Node refuses them in NODE_OPTIONS, so the command starts itself again in place: the same process id,
// folder, environment and streams, before anything has run. Windows cannot do that, and the fault was never seen there.
const OPTIONS = ['--no-concurrent-recompilation', '--no-concurrent-sparkplug'];
if (process.platform !== 'win32' && process.execve && !OPTIONS.every((o) => process.execArgv.includes(o))) {
  try { process.execve(process.execPath, [process.execPath, ...process.execArgv, ...OPTIONS, ...process.argv.slice(1)]); }
  catch { /* refused by the system: Node 26.1 and newer go on without the options; Node 24 and 26.0 end here, before anything has run */ }
}
