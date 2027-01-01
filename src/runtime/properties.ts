import { hostListOwnKeys } from "./marks.ts";

// In Qt 5.15, turning a data property into a property with `get` can write to a wrong property of a different object, or stop the app with SIGSEGV. A `delete` before the change does not help. So this function calls `get` at once and keeps a data property. A `set` function has no such replacement, so it throws.
function defineProperty(target: object, key: PropertyKey, descriptor: PropertyDescriptor) {
  const isAccessor = "get" in descriptor || "set" in descriptor;
  const current = isAccessor ? Reflect.getOwnPropertyDescriptor(target, key) : undefined;
  const isChangeToAccessor = current !== undefined && "value" in current;

  if (isChangeToAccessor && (descriptor.set !== undefined || descriptor.get === undefined)) {
    throw new TypeError(`Qt 5.15 cannot safely change the property ${String(key)}.`);
  }

  const safeDescriptor = isChangeToAccessor
    ? {
        value: descriptor.get?.call(target),
        enumerable: descriptor.enumerable ?? current.enumerable ?? false,
        configurable: descriptor.configurable ?? current.configurable ?? false,
      }
    : descriptor;

  if (!Reflect.defineProperty(target, key, safeDescriptor)) {
    throw new TypeError(`Cannot redefine property: ${String(key)}`);
  }

  return target;
}

function defineProperties(target: object, descriptors: PropertyDescriptorMap) {
  for (const key of hostListOwnKeys(descriptors)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(descriptors, key);

    if (descriptor?.enumerable && descriptor.value !== undefined) {
      defineProperty(target, key, descriptor.value);
    }
  }

  return target;
}

const spread = Object.assign;

export {
  defineProperties as hostDefineProperties,
  defineProperty as hostDefineProperty,
  spread as hostSpread,
};
