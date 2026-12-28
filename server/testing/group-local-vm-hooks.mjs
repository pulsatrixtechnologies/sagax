// Loaded only by group-local-vm.e2e.test.ts via --import. Replace the container
// boundary, preserving the real server, lease code, MCP config and fake driver.
import { registerHooks } from 'node:module';
import { jsLiteral } from '../../scripts/testing/js-literal.mjs';
const state = process.env.SAGAX_TEST_VM_STATE;
if (!state) throw new Error('An explicit isolated VM state file is required');
const actual = new URL('../computer/container-computer.ts?actual', import.meta.url).href;
const mock = new URL('./group-local-vm-mock.mjs', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/container-computer.ts')) return { url: mock, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === mock) return { format: 'module', shortCircuit: true, source: `
      export * from ${jsLiteral(actual)};
      import { desktopFolders } from '../computer/desktop-shared-folder.ts';
      import { SHARED_LOCAL_VM_TARGET } from ${jsLiteral(actual)};
      import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
      const file = ${jsLiteral(state)};
      const read = () => JSON.parse(readFileSync(file, 'utf8'));
      export async function containerRuntimeStatus() { return { runtime: 'podman', daemonUp: true }; }
      export async function containerExec(target, command) {
        writeFileSync(file + '.exec', JSON.stringify({ target, command }));
        return { exitCode: 0, stdout: 'fixture command completed', stderr: '', timedOut: false };
      }
      export async function containerComputerExists(_runtime, target) {
        const state = read();
        return state.containers ? state.containers.includes(target.key) : !state.noContainers;
      }
      export async function containerComputerStatus(_run, _platform, target = SHARED_LOCAL_VM_TARGET) {
        writeFileSync(file + '.entered', target.key);
        while (read().blocked || read().blockedTarget === target.key) await new Promise(r => setTimeout(r, 30));
        const missing = !(await containerComputerExists('podman', target));
        const stopped = read().stopped?.includes(target.key);
        const ready = !missing && !stopped && !read().failed;
        return { shared_folders: desktopFolders(target.key), runtime: 'podman', daemonUp: true, image: true, create_supported: true, managed: !missing,
          container: missing ? 'missing' : stopped ? 'stopped' : 'running', ready,
          imageMatches: true, network: 'loopback', security: 'hardened', persistence: 'durable', resumable: Boolean(stopped),
          // A desktop without a shared folder reports null so the real resume check can distinguish it from an unavailable folder.
          shared_folder: null, shared_folder_guest_path: "/mnt/shared",
          stopped_at: stopped ? read().stoppedAt : null, problem: ready ? null : 'fixture desktop unavailable',
          // a fixture that names its boots (state.boots) reports the running desktop's, as a runtime does
          started_at: !missing && !stopped ? read().boots?.[target.key] ?? null : null,
          container_name: target.containerName, target_key: target.key, workspace_path: target.workspaceDir };
      }
      export async function containerComputerAction(action, _run, _platform, target = SHARED_LOCAL_VM_TARGET) {
        // state.holdStart: a desktop that takes its time to come up
        while ((action === 'run' || action === 'start') && read().holdStart) await new Promise(r => setTimeout(r, 30));
        const state = read();
        if (!state.containers || !['run', 'start', 'stop', 'remove'].includes(action)) throw new Error('Unexpected container mutation in VM routing test');
        if (state.boots && (action === 'run' || action === 'start')) state.boots = { ...state.boots, [target.key]: 'boot-' + Date.now() };
        if (action === 'run') {
          mkdirSync(target.workspaceDir, { recursive: true });
          state.containers.push(target.key);
        } else if (action === 'stop') {
          state.stopped = [...(state.stopped ?? []), target.key];
          state.stoppedAt = new Date().toISOString();
        } else if (action === 'start') {
          state.stopped = (state.stopped ?? []).filter(key => key !== target.key);
        } else state.containers = state.containers.filter(key => key !== target.key);
        state.actions = [...(state.actions ?? []), { action, target: target.key }];
        writeFileSync(file, JSON.stringify(state));
        return containerComputerStatus(_run, _platform, target);
      }
    ` };
    const result = nextLoad(url, context);
    if (url.endsWith('/local-vm-idle.ts')) {
      return { ...result, source: `import { readFileSync as readVmIdle } from 'node:fs';\n` +
        String(result.source).replaceAll('checkedIdleMs(idleMs)', `(JSON.parse(readVmIdle(${jsLiteral(state)}, 'utf8')).idleMs ?? checkedIdleMs(idleMs))`) };
    }
    if (url.endsWith('/local-vm-lease.ts')) {
      return { ...result, source: `import { readFileSync as readVmClock } from 'node:fs';\n` +
        String(result.source).replaceAll('Date.now()', `(Date.now() + (JSON.parse(readVmClock(${jsLiteral(state)}, 'utf8')).clockOffset || 0))`) };
    }
    // 9e50628aa moved the real completion emitter into create-instance.
    if (url.endsWith('/drivers/claude/create-instance.ts')) {
      const source = String(result.source);
      const emitter = 'for (const l of Array.from(listeners)) l(event);';
      if (source.split(emitter).length !== 2) throw new Error('Claude completion emitter seam changed');
      return { ...result, source: `import { existsSync as existsVmRelease, readFileSync as readVmEvents, writeFileSync as writeVmEvent } from 'node:fs';\n` +
        source.replace(emitter,
          `if (event.type === 'turn.completed') {\n        const fixture = JSON.parse(readVmEvents(${jsLiteral(state)}, 'utf8'));\n        if (fixture.dropCompletion) return;\n        if (fixture.holdCompletion) { writeVmEvent(${jsLiteral(state)} + '.completionheld', event.turnId ?? ''); const timer = setInterval(() => { if (!existsVmRelease(${jsLiteral(state)} + '.releasecompletion')) return; clearInterval(timer); writeVmEvent(${jsLiteral(state)} + '.latecompleted', event.turnId ?? ''); for (const l of Array.from(listeners)) l(event); }, 10); return; }\n      }\n      for (const l of Array.from(listeners)) l(event);`) };
    }
    if (url.endsWith('/turn-watchdog.ts')) {
      // The stall seam: the watchdog's silence test, rewritten so a fixture
      // can stall a turn at once. A seam that no longer matches would leave
      // every stall test waiting for nothing, so it fails loudly instead.
      const watchdog = String(result.source);
      const silence = 'at - turn.lastEventAt < limit.ms';
      if (watchdog.split(silence).length !== 2 || watchdog.split('this.opts = opts;').length !== 2) throw new Error('turn watchdog stall seam changed');
      return { ...result, source: `import { readFileSync as readVmWatch } from 'node:fs';\n` +
        watchdog.replace('this.opts = opts;', 'this.opts = { ...opts, checkMs: 30 };')
          .replace(silence, `at - turn.lastEventAt < (JSON.parse(readVmWatch(${jsLiteral(state)}, 'utf8')).stall ? 0 : JSON.parse(readVmWatch(${jsLiteral(state)}, 'utf8')).stallThread === turn.threadId ? 100 : limit.ms)`) };
    }
    if (url.endsWith('/turn-dispatch-guard.ts')) {
      // wedgeClear parks a room turn inside waitForClear, the pre-id
      // quarantine a prior turn's cancelled handshake can hold open while
      // its TTL runs — the real delayed-setup window where a stall used to
      // find no completion handler. The clearwait marker lets a test prove
      // the turn reached that park before it flips the stall on; entry into
      // containerComputerStatus alone only proves readiness started.
      return { ...result, source: `import { readFileSync as readVmClear, writeFileSync as writeVmClear } from 'node:fs';\n` +
        String(result.source).replace('async waitForClear(threadId: string): Promise<void> {',
          `async waitForClear(threadId: string): Promise<void> {\n      writeVmClear(${jsLiteral(state)} + '.clearwait', '1');\n      while (JSON.parse(readVmClear(${jsLiteral(state)}, 'utf8')).wedgeClear) await new Promise((resolve) => setTimeout(resolve, 20));`) };
    }
    if (url.endsWith('/room-turn-timeout.ts')) {
      return { ...result, source: `import { readFileSync as readVmDeadline } from 'node:fs';\n` +
        String(result.source).replace('this.remainingMs = roomTurnTimeoutMs(minutes);',
          `this.remainingMs = JSON.parse(readVmDeadline(${jsLiteral(state)}, 'utf8')).timeout ? 5000 : roomTurnTimeoutMs(minutes);`) };
    }
    return result;
  },
});
