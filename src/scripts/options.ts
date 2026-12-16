/** Validation of the options of `connectScripts`: complete, before any effect. */

import type { ConsentManager } from '../index.ts';
import {
  assertOptionalFunction,
  copyOptionalOwn,
  describeItem,
  ignore,
  rejectUnknownKeys,
} from '../internal/index.ts';
import { COOKIES, isIntegration } from './catalog.ts';
import { cookieMatcher, parsePattern, type CookieMatcher } from './cookies.ts';
import type { Integration, PlaceholderRenderer, RevokeEvent, ScriptsOptions } from './index.ts';

/** Keys of {@link ScriptsOptions}, in validation order. */
const OPTION_KEYS = [
  'purposes',
  'revocation',
  'onRevoke',
  'renderPlaceholder',
  'canReload',
  'debug',
] as const;

/** Options that hold functions of the application, in validation order. */
const CALLBACK_KEYS = ['onRevoke', 'renderPlaceholder', 'canReload'] as const;

/** The options of {@link CALLBACK_KEYS}, once validated. */
type Callbacks = Pick<ScriptsOptions, (typeof CALLBACK_KEYS)[number]>;

/** Keys of {@link ScriptsPurposeOptions}. */
const PURPOSE_KEYS = ['integrations', 'cookies'] as const;

/** Validated options. */
export interface Settings {
  /** Cookies of each purpose that has any. */
  readonly cookies: ReadonlyMap<string, CookieMatcher>;
  readonly reload: boolean;
  readonly onRevoke: ((event: RevokeEvent) => void) | undefined;
  readonly renderPlaceholder: PlaceholderRenderer | undefined;
  readonly canReload: () => boolean;
  readonly debug: boolean;
  /** Writes to the console with `debug`; does nothing otherwise. */
  readonly warn: (message: string) => void;
}

/**
 * Validates every item of an optional array.
 *
 * @throws {TypeError} `value` is neither `undefined` nor an array, or `parse` refuses an item.
 */
function parseList<T>(value: unknown, name: string, parse: (item: unknown) => T): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError(`[lgpder] "${name}" must be an array.`);
  // Every index is visited and read only as an own property: a hole of a sparse array is refused
  // by `parse`, never filled with a value planted on a polluted prototype.
  return Array.from({ length: value.length }, (_, index) =>
    parse(Object.hasOwn(value, index) ? value[index] : undefined),
  );
}

/** @throws {TypeError} `value` is not a built-in integration. */
function parseIntegration(value: unknown): Integration {
  if (!isIntegration(value)) {
    throw new TypeError(`[lgpder] Unknown integration: ${describeItem(value)}.`);
  }
  return value;
}

/**
 * The cookies of each purpose: the ones of its integrations and its own.
 *
 * @throws {RangeError} A purpose is not configured.
 * @throws {TypeError} Invalid options of a purpose.
 */
function parsePurposes(consent: ConsentManager, purposes: unknown): Map<string, CookieMatcher> {
  const cookies = new Map<string, CookieMatcher>();
  const own = copyOptionalOwn(purposes, '[lgpder] "purposes" must be an object.');
  for (const [id, value] of Object.entries(own)) {
    if (!Object.hasOwn(consent.purposes, id)) {
      throw new RangeError(`[lgpder] Unknown purpose: ${JSON.stringify(id)}.`);
    }
    const options = copyOptionalOwn(
      value,
      `[lgpder] The options of ${JSON.stringify(id)} must be an object.`,
    );
    rejectUnknownKeys(options, PURPOSE_KEYS);
    const patterns = [
      ...parseList(options['integrations'], 'integrations', parseIntegration).flatMap(
        (integration) => COOKIES[integration],
      ),
      ...parseList(options['cookies'], 'cookies', parsePattern),
    ];
    if (patterns.length > 0) cookies.set(id, cookieMatcher(patterns));
  }
  return cookies;
}

/**
 * Validates every option, in the order of {@link OPTION_KEYS}, before any effect.
 *
 * @throws {TypeError} Invalid options.
 * @throws {RangeError} `purposes` has a purpose that is not configured.
 */
export function parseOptions(consent: ConsentManager, options: unknown): Settings {
  const own = copyOptionalOwn(options, '[lgpder] Options must be an object.');
  rejectUnknownKeys(own, OPTION_KEYS);
  const cookies = parsePurposes(consent, own['purposes']);
  const { revocation = 'reload', debug = false } = own;
  if (revocation !== 'reload' && revocation !== 'manual') {
    throw new TypeError('[lgpder] "revocation" must be "reload" or "manual".');
  }
  for (const name of CALLBACK_KEYS) assertOptionalFunction(own[name], name);
  const { onRevoke, renderPlaceholder, canReload = (): boolean => true } = own as Callbacks;
  if (typeof debug !== 'boolean') throw new TypeError('[lgpder] "debug" must be a boolean.');
  return {
    cookies,
    reload: revocation === 'reload',
    onRevoke,
    renderPlaceholder,
    canReload,
    debug,
    warn: debug
      ? (message): void => {
          console.warn(message);
        }
      : ignore,
  };
}
