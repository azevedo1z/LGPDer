/**
 * Helpers shared by the layers: reading untrusted options only as own properties, calling code of
 * the application without letting it stop the layer, and quoting values in error messages.
 *
 * Internal: this folder is not a subpath of the package, imports nothing outside itself and has no
 * effect on import. The core does not use it.
 */

/** Does nothing. */
export function ignore(): void {
  // nothing to do
}

/**
 * Calls a function that may throw: one of the application, or a browser API the page may refuse,
 * such as `document.cookie` in an opaque origin. An exception is rethrown in a microtask, as the
 * manager does with its listeners, so the layer goes on and the error stays visible.
 *
 * @returns The result of `fn`, or `undefined` when it throws.
 */
export function callGuarded<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
    return undefined;
  }
}

/**
 * Copies the own enumerable properties of `value` to a null-prototype object, so that a property
 * planted on a polluted prototype, such as an `endpoint` of another site, is never read.
 *
 * @throws {TypeError} `value` is not an object, with `message`.
 */
export function copyOwn(value: unknown, message: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw new TypeError(message);
  return Object.assign(Object.create(null) as Record<string, unknown>, value);
}

/**
 * {@link copyOwn} of a value that may be absent: `undefined` results in an empty object.
 *
 * @throws {TypeError} `value` is neither `undefined` nor an object, with `message`.
 */
export function copyOptionalOwn(value: unknown, message: string): Record<string, unknown> {
  return value === undefined
    ? (Object.create(null) as Record<string, unknown>)
    : copyOwn(value, message);
}

/** @throws {TypeError} `own` has a key outside `keys`. */
export function rejectUnknownKeys(
  own: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): void {
  const unknown = Object.keys(own).find((key) => !keys.includes(key));
  if (unknown !== undefined) {
    throw new TypeError(`[lgpder] Unknown option: ${JSON.stringify(unknown)}.`);
  }
}

/** @throws {TypeError} `value` is neither `undefined` nor a function. */
export function assertOptionalFunction(value: unknown, name: string): void {
  if (value !== undefined && typeof value !== 'function') {
    throw new TypeError(`[lgpder] "${name}" must be a function.`);
  }
}

/**
 * `value` as quoted text for an error message: a primitive as `String` writes it, and an object or
 * a function as its type, so that no code of the application (`toString`) runs and building the
 * message never throws.
 */
export function describeItem(value: unknown): string {
  const isObject = (typeof value === 'object' && value !== null) || typeof value === 'function';
  return JSON.stringify(isObject ? typeof value : String(value));
}
