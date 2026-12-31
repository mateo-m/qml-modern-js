import { hostNavigator } from "./web.ts";

/** The timers of the QML side. In Qt 5.15 only a QML object can wait, so the app gives these two functions. */
export type HostTimers = {
  readonly start: (handle: number, delayMs: number) => void;
  readonly stop: (handle: number) => void;
};

let hostTimers: HostTimers | undefined;

/** Give the timers to the bundle. Call this before any code calls `setTimeout`. */
export function installHostTimers(timers: HostTimers) {
  hostTimers = timers;
}

const timerRuns = new Map<number, () => void>();

let lastTimer = 0;

/** Run the code that waits for this timer. Call it when the QML timer fires. */
export function fireHostTimer(handle: number) {
  const run = timerRuns.get(handle);

  timerRuns.delete(handle);
  run?.();
}

/** Set `globalThis.navigator.language`, which is `en` before this call. */
export function installHostLanguage(language: string) {
  hostNavigator.language = language;
}

function readHostTimers() {
  if (hostTimers === undefined) throw new Error("The QML root did not give its timers.");

  return hostTimers;
}

export function startTimeout(run: (...values: unknown[]) => void, delayMs = 0, ...values: unknown[]) {
  const handle = ++lastTimer;

  timerRuns.set(handle, () => run(...values));
  readHostTimers().start(handle, Math.max(0, delayMs));

  return handle;
}

export function startInterval(run: (...values: unknown[]) => void, delayMs = 0, ...values: unknown[]) {
  const handle = ++lastTimer;

  const wait = () => {
    timerRuns.set(handle, () => {
      wait();
      run(...values);
    });
    readHostTimers().start(handle, Math.max(0, delayMs));
  };

  wait();

  return handle;
}

export function stopTimeout(handle: number | undefined) {
  if (handle !== undefined && timerRuns.delete(handle)) readHostTimers().stop(handle);
}
