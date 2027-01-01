import { HostIntl } from "./intl.ts";
import { HostTextDecoder, HostTextEncoder } from "./text-encoding.ts";
import { HostUrl, HostUrlSearchParams } from "./url.ts";
import {
  HostBlob,
  HostHeaders,
  HostRequest,
  HostResponse,
  hostCrypto,
  hostNavigator,
  hostPerformance,
} from "./web.ts";
import { startInterval, startTimeout, stopTimeout } from "./setup.ts";

type AbortEvent = {
  readonly type: "abort";
  readonly target: HostAbortSignal;
  readonly currentTarget: HostAbortSignal;
  readonly preventDefault: () => void;
  readonly stopPropagation: () => void;
  readonly stopImmediatePropagation: () => void;
};

type AbortHandler = (this: HostAbortSignal, event: AbortEvent) => void;

type AbortListener = AbortHandler | { readonly handleEvent: (event: AbortEvent) => void };

type ListenerOptions = {
  readonly capture?: boolean;
  readonly once?: boolean;
  readonly signal?: HostAbortSignal;
};

/** Each listener with its own object, so one that the app removes and adds again in the middle of an event does not run in it. */
type AbortListeners = Map<AbortListener, object>;

type AbortReason = Error;

class HostAbortSignal {
  aborted = false;
  reason: AbortReason | undefined = undefined;
  #onabort: AbortHandler | null = null;
  /** As on the web, a listener with `capture` is another one than the same listener without it, and runs first. */
  readonly #captureListeners: AbortListeners = new Map();
  readonly #listeners: AbortListeners = new Map();
  /** As on the web, a listener with this signal in its options goes away before the listeners of this signal run. */
  readonly #removals: (() => void)[] = [];
  /** The signals that `any` made from this one, and for such a signal, the ones that it came from. */
  readonly #dependents: HostAbortSignal[] = [];
  #sources: readonly HostAbortSignal[] = [];
  readonly #runOnabort: AbortHandler = (event) => this.#onabort?.call(this, event);

  static abort(reason?: AbortReason) {
    const signal = new HostAbortSignal();
    signal.markAborted(reason);

    return signal;
  }

  static timeout(delayMs: number) {
    const signal = new HostAbortSignal();
    startTimeout(() => signal.markAborted(createAbortError("TimeoutError")), delayMs);

    return signal;
  }

  static any(signals: Iterable<HostAbortSignal>) {
    const signal = new HostAbortSignal();
    const sources = [...signals];
    const aborted = sources.find((source) => source.aborted);

    if (aborted) {
      signal.markAborted(aborted.reason);

      return signal;
    }

    signal.#sources = sources;
    for (const source of sources) source.addDependent(signal);

    return signal;
  }

  get [Symbol.toStringTag]() {
    return "AbortSignal";
  }

  get onabort() {
    return this.#onabort;
  }

  // As on the web, the handler runs in the order in which the app added it.
  set onabort(handler: AbortHandler | null) {
    this.#onabort = handler;

    if (handler) addListener(this.#listeners, this.#runOnabort);
    else this.#listeners.delete(this.#runOnabort);
  }

  #getListeners(options: ListenerOptions | boolean | undefined) {
    const isCapture = typeof options === "object" ? options?.capture : options;

    return isCapture ? this.#captureListeners : this.#listeners;
  }

  // The signal aborts one time only, so `once` changes nothing.
  addEventListener(type: string, listener: AbortListener, options?: ListenerOptions | boolean) {
    const signal = typeof options === "object" ? options?.signal : undefined;

    if (type !== "abort" || signal?.aborted) return;

    const listeners = this.#getListeners(options);
    const entry = addListener(listeners, listener);

    signal?.addRemoval(() => {
      if (listeners.get(listener) === entry) listeners.delete(listener);
    });
  }

  removeEventListener(type: string, listener: AbortListener, options?: ListenerOptions | boolean) {
    if (type === "abort") this.#getListeners(options).delete(listener);
  }

  throwIfAborted() {
    if (this.aborted) throw this.reason;
  }

  // The signal can come from another bundle, which has its own copy of this class. Only its methods can reach its private fields.
  addRemoval(remove: () => void) {
    this.#removals.push(remove);
  }

  addDependent(signal: HostAbortSignal) {
    if (this.#sources.length === 0) this.#dependents.push(signal);
    else for (const source of this.#sources) source.addDependent(signal);
  }

  // As on the web, all the signals from `any` are aborted before the first listener runs, so no listener can prevent it.
  markAborted(reason: AbortReason | undefined) {
    if (this.aborted) return;

    const cause = reason === undefined ? createAbortError("AbortError") : reason;
    const signals: HostAbortSignal[] = [];

    for (const signal of [this, ...this.#dependents]) {
      if (signal.aborted) continue;
      signal.aborted = true;
      signal.reason = cause;
      signals.push(signal);
    }
    for (const signal of signals) signal.runListeners();
  }

  runListeners() {
    let isStopped = false;
    const event: AbortEvent = {
      type: "abort",
      target: this,
      currentTarget: this,
      preventDefault: () => {},
      stopPropagation: () => {},
      stopImmediatePropagation: () => {
        isStopped = true;
      },
    };

    for (const remove of this.#removals.splice(0)) remove();
    for (const listeners of [this.#captureListeners, this.#listeners]) {
      for (const [listener, entry] of [...listeners]) {
        if (isStopped) break;
        // A listener can remove a later one.
        if (listeners.get(listener) !== entry) continue;

        // As on the web, an error in one listener stops neither the others nor the code that aborts.
        try {
          if (typeof listener === "function") listener.call(this, event);
          else listener.handleEvent(event);
        } catch (error) {
          console.error(error);
        }
      }
    }

    this.#captureListeners.clear();
    this.#listeners.clear();
  }
}

const addListener = (listeners: AbortListeners, listener: AbortListener) => {
  const entry = {};

  if (!listeners.has(listener)) listeners.set(listener, entry);

  return entry;
};

class HostAbortController {
  readonly signal = new HostAbortSignal();

  abort(reason?: AbortReason) {
    this.signal.markAborted(reason);
  }
}

function createAbortError(name: "AbortError" | "TimeoutError") {
  const error = new HostError(
    name === "TimeoutError" ? "The operation timed out." : "The operation was aborted.",
  );

  error.name = name;

  return error;
}

// Qt 5.15 has no globalThis. In a module, a function made from text is the only path to the global object.
const nativeGlobal: typeof globalThis = new Function("return this")();

// The global object of QML is read-only. This object holds the added names, and it reads every other name from the global object.
// `navigator` is only here, and not a name of its own. A package that finds `typeof navigator` takes the path for a browser. Better Auth, for example, then reads `navigator.onLine` and thinks that there is no connection.
const hostGlobal = Object.create(
  nativeGlobal,
  Object.getOwnPropertyDescriptors({
    crypto: hostCrypto,
    navigator: hostNavigator,
    // The ones of the engine are slow, and its WeakMap can stop the app.
    Map,
    Set,
    WeakMap,
    WeakSet,
  }),
);

// Qt 5.15 has no BigInt, and some packages call `BigInt()` when they load. This function gives a plain number, so a value above 2^53 is wrong. Code that needs real BigInt arithmetic, such as Ed25519, gives wrong results here.
const HostBigInt = (value: string | number | boolean) => Number(value);

// The package makes an `Error` when it loads, so it loads at the first use, after this file.
const loadBase64 = (): typeof import("base-64") => require("base-64");

const decodeBase64 = (text: string) => loadBase64().decode(text);

const encodeBase64 = (text: string) => loadBase64().encode(text);

// The `Object.keys` of QML calls each getter of the object, and then the clone reads it a second time. In Qt 5.15.2, `propertyIsEnumerable` stops the app on some proxies.
const listKeys = (source: object) =>
  Object.getOwnPropertyNames(source).filter(
    (name) => Reflect.getOwnPropertyDescriptor(source, name)?.enumerable,
  );

let cloneValue: typeof structuredClone | undefined;

// The package reads `globalThis` when it loads, so it loads at the first call, after this file. Its `stable` file would also bring other `Map` and `Set` classes than the ones of the app. It takes a function from `path` before it takes the one of the engine.
function hostStructuredClone<Value>(value: Value): Value {
  if (cloneValue === undefined) {
    const path: typeof import("core-js-pure/internals/path") = require("core-js-pure/internals/path");

    path.Object = { ...path.Object, keys: listKeys };
    require("core-js-pure/modules/web.dom-exception.constructor");
    require("core-js-pure/modules/web.structured-clone");
    cloneValue = path.structuredClone;
  }

  return cloneValue(value);
}

const NativeError = Error;

// In Qt 5.15 the name and the message of Error.prototype are read-only, so `error.name = "X"` throws in a module. This class lets each error change them. A package such as Zod changes the message of each error that it makes.
class HostError extends NativeError {
  static override [Symbol.hasInstance](value: Error) {
    return this === HostError
      ? value instanceof NativeError
      : Function.prototype[Symbol.hasInstance].call(this, value);
  }
}

for (const key of ["name", "message"] as const) {
  Object.defineProperty(HostError.prototype, key, {
    configurable: true,
    get: () => NativeError.prototype[key],
    set(this: HostError, value: string) {
      Object.defineProperty(this, key, { value, writable: true, configurable: true });
    },
  });
}

// Qt 5.15 does not have these names, and a QML module cannot add a global. So esbuild replaces each use of a name with the export of this file.
export {
  HostUrl as URL,
  HostUrlSearchParams as URLSearchParams,
  HostAbortController as AbortController,
  HostAbortSignal as AbortSignal,
  HostBigInt as BigInt,
  HostBlob as Blob,
  decodeBase64 as atob,
  encodeBase64 as btoa,
  HostError as Error,
  HostHeaders as Headers,
  HostIntl as Intl,
  HostRequest as Request,
  HostResponse as Response,
  HostTextDecoder as TextDecoder,
  HostTextEncoder as TextEncoder,
  hostCrypto as crypto,
  hostGlobal as globalThis,
  hostPerformance as performance,
  hostStructuredClone as structuredClone,
  startInterval as setInterval,
  startTimeout as setTimeout,
  stopTimeout as clearInterval,
  stopTimeout as clearTimeout,
};
