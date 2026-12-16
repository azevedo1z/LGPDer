/**
 * LGPDer scripts: blocks scripts, iframes and images until their purposes are granted, runs the
 * code of the application on a grant and gives a revocation real effect on the page.
 *
 * Elements marked with `data-consent` stay blocked until every purpose they name is granted. A
 * revocation blocks the iframes and images of the purpose again, stops the code registered with
 * `onGranted`, removes the cookies of the purpose and, when code that cannot be stopped is still
 * running, reloads the page. The layer decides from the current state of the manager, never from
 * the notification alone, so a decision made while a notification is delivered is never undone.
 *
 * @packageDocumentation
 */

import type { ConsentChoices, ConsentManager, ConsentSnapshot, ConsentStatus } from '../index.ts';
import { callGuarded, describeItem, ignore } from '../internal/index.ts';
import { deleteCookies } from './cookies.ts';
import { createElements } from './elements.ts';
import { parseOptions } from './options.ts';
import { createRegistrations } from './registrations.ts';
import { createRevocation } from './revocation.ts';

/* eslint-disable @typescript-eslint/consistent-indexed-object-style -- the mapped type of
 * `ScriptsOptions.purposes` is the shape of the published API, as in the core. */

/** Built-in integration: brings the list of cookies removed on a revocation. */
export type Integration = 'google-analytics' | 'google-ads';

/** Options of one purpose in {@link ScriptsOptions.purposes}. */
export interface ScriptsPurposeOptions {
  /**
   * Built-in integrations used by the purpose, whose cookies are removed when it is not granted:
   * `'google-analytics'` (`_ga`, `_ga_*`, `_gid`, `_gat`, `_gat_*`, `_gac_*`) and `'google-ads'`
   * (`_gcl_*`).
   */
  readonly integrations?: readonly Integration[] | undefined;
  /**
   * Own cookie names of the purpose, removed when it is not granted; a trailing `*` matches any
   * suffix (`'my_tracker_*'`). A lone `'*'` is refused.
   */
  readonly cookies?: readonly string[] | undefined;
}

/**
 * Revocation reported by {@link ScriptsOptions.onRevoke}. Frozen object.
 *
 * @typeParam P - Union of the purpose ids.
 */
export interface RevokeEvent<P extends string = string> {
  /** Revoked purposes, in configuration order. */
  readonly purposes: readonly P[];
  /** Whether code that cannot be stopped is still running on this page. */
  readonly requiresReload: boolean;
}

/**
 * What a placeholder needs to know about the blocked iframe it stands for. Frozen object.
 *
 * @typeParam P - Union of the purpose ids.
 */
export interface PlaceholderContext<P extends string = string> {
  /** The blocked iframe (hidden while the placeholder is shown). */
  readonly element: HTMLIFrameElement;
  /** Every purpose of its data-consent, in attribute order. */
  readonly purposes: readonly P[];
  /** Loads this element only, on this page, without recording a decision. */
  readonly load: () => void;
}

/**
 * Builds the placeholder shown before a blocked iframe, such as the one of `createPlaceholder` of
 * the ui layer. Called once each time the iframe becomes blocked; anything other than an element
 * is refused, and nothing is inserted.
 *
 * @typeParam P - Union of the purpose ids.
 */
export type PlaceholderRenderer<P extends string = string> = (
  context: PlaceholderContext<P>,
) => Element;

/**
 * Options of {@link connectScripts}. Read only as own properties; unknown keys are rejected.
 *
 * @typeParam P - Union of the purpose ids.
 */
export interface ScriptsOptions<P extends string = string> {
  /** Cookies of each purpose, removed when it is not granted. */
  readonly purposes?: { readonly [K in P]?: ScriptsPurposeOptions } | undefined;
  /**
   * What to do when a revoked purpose left code running that cannot be stopped: a script it
   * activated, or an `onGranted` function without cleanup. `'reload'` reloads the page once the
   * notification is delivered; `'manual'` leaves it to `onRevoke`. Default: `'reload'`.
   */
  readonly revocation?: 'reload' | 'manual' | undefined;
  /** Called on every revocation, in both modes, after the page was cleaned. */
  readonly onRevoke?: ((event: RevokeEvent<P>) => void) | undefined;
  /** Builds the placeholder of each blocked iframe. Without it, nothing is inserted. */
  readonly renderPlaceholder?: PlaceholderRenderer<P> | undefined;
  /**
   * Checked right before reloading: the reload happens only if it returns `true`, such as
   * `isPersisted` of the storage layer, since reloading without the revocation saved would bring
   * back the grant. Default: `() => true`.
   */
  readonly canReload?: (() => boolean) | undefined;
  /** Warns in the console about elements and scripts that are not blocked as expected. */
  readonly debug?: boolean | undefined;
}

/**
 * Handle of the scripts layer. Frozen object; the functions do not depend on `this`. After
 * {@link ConsentScripts.destroy}, every other function throws
 * `Error('[lgpder] This instance was destroyed.')`.
 *
 * @typeParam P - Union of the purpose ids.
 */
export interface ConsentScripts<P extends string = string> {
  /** Processes [data-consent] elements not yet seen under `root` (default: document). */
  readonly scan: (root?: ParentNode) => void;
  /**
   * Runs `fn` when `purpose` is granted, right away if it already is. If `fn` returns a function,
   * it is called when the purpose stops being granted, and `fn` runs again on a new grant;
   * otherwise `fn` never runs again on this page, and a revocation of the purpose requires a
   * reload.
   *
   * @returns Function that cancels the registration and calls the pending cleanup.
   * @throws {RangeError} `purpose` is not configured.
   * @throws {TypeError} `fn` is not a function.
   */
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- fn may return nothing or a cleanup
  readonly onGranted: (purpose: P, fn: () => void | (() => void)) => () => void;
  /**
   * Whether applying `choices` would reload the page: in the `'reload'` mode, when it revokes a
   * purpose that left code running.
   *
   * @throws {TypeError} `choices` is not a plain object, or a value is not `'granted'`, `'denied'`
   * or `undefined`.
   * @throws {RangeError} `choices` has a purpose that is not configured.
   */
  readonly wouldReload: (choices: ConsentChoices<P>) => boolean;
  /**
   * Stops following the manager, calls the pending cleanups of `onGranted` and removes the
   * placeholders; loaded content stays. Idempotent.
   */
  readonly destroy: () => void;
}

/* eslint-enable @typescript-eslint/consistent-indexed-object-style */

const DESTROYED = '[lgpder] This instance was destroyed.';
const ROOT = '[lgpder] "root" must be a document, an element or a fragment.';

/** Whether `value` can be scanned: a document, an element or a fragment. */
function isParentNode(value: unknown): value is ParentNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { readonly querySelectorAll?: unknown }).querySelectorAll === 'function'
  );
}

/** Whether `value` is an object whose prototype is `Object.prototype` or `null`. */
function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Connects a manager to the elements of the page and to the code of the application.
 *
 * Blocked elements, all with `data-consent` listing one or more purposes separated by spaces:
 *
 * - `<script type="text/plain" data-consent="..." [data-src="..."]>`, inline or external: activated
 *   once, as a real script with the other attributes, the `nonce` and `async = false`. It is never
 *   run again on this page.
 * - `<iframe data-consent="..." data-src="...">` and `<img data-consent="..." data-src="...">`:
 *   without `src` until loaded, and blocked again on a revocation. A blocked iframe shows the
 *   placeholder of `renderPlaceholder`. An iframe whose `data-src` is a `javascript:` address is
 *   never loaded, and gets no placeholder.
 *
 * An element is activated only when every purpose it names is configured and granted; an empty
 * `data-consent` never is. Activated elements get the `data-consent-active` attribute, so a later
 * instance on the same page knows which code is running. Elements inserted later are processed by
 * {@link ConsentScripts.scan}; there is no automatic interception.
 *
 * On connection, the cookies of every purpose that is not granted are removed. On a revocation
 * (a purpose this layer applied as granted that no longer is), in any mode: iframes and images of
 * the purpose are blocked again, the cleanups of `onGranted` are called, the cookies of the purpose
 * are removed and `onRevoke` is called. If the purpose activated a script on this page or ran an
 * `onGranted` function without cleanup, the `'reload'` mode reloads the page once, in a microtask,
 * if `canReload()` allows it; once a reload is scheduled, nothing else is activated. A reload that
 * `canReload()` refuses is dropped: activation goes on, and a later revocation tries again.
 *
 * Outside the browser (no `document`), the options are validated and the handle does nothing.
 *
 * Connect the storage first, so that the revocation is saved before the reload.
 *
 * @typeParam P - Union of the purpose ids.
 * @param consent - Manager whose purposes control the page.
 * @param options - Cookies per purpose, revocation mode, callbacks and debug warnings.
 * @returns Frozen handle.
 * @throws {TypeError} Invalid options.
 * @throws {RangeError} `options.purposes` has a purpose that is not configured.
 *
 * @example
 * ```ts
 * const consent = createConsentManager({ purposes: { analytics: {} } });
 * const storage = connectStorage(consent);
 * const scripts = connectScripts(consent, {
 *   purposes: { analytics: { integrations: ['google-analytics'] } },
 *   canReload: storage.isPersisted,
 * });
 * ```
 */
export function connectScripts<P extends string>(
  consent: ConsentManager<P>,
  options?: ScriptsOptions<P>,
): ConsentScripts<P>;
export function connectScripts(consent: ConsentManager, options?: unknown): ConsentScripts {
  const settings = parseOptions(consent, options);
  const ids = Object.keys(consent.purposes);
  const isPurpose = (id: string): boolean => Object.hasOwn(consent.purposes, id);
  const inBrowser = typeof document !== 'undefined';

  // Status this layer last applied to the page; every purpose starts pending.
  let applied: Readonly<Record<string, ConsentStatus>> = consent.getServerSnapshot().status;
  let swept = false;
  let reconciling = false;
  // Reconciliations requested, including the ones folded into the loop of a running one.
  let requests = 0;
  let destroyed = false;
  let unsubscribe: (() => void) | undefined;
  const isAlive = (): boolean => !destroyed;
  const revocation = createRevocation(settings, isAlive, () => {
    reconcile();
  });
  const registrations = createRegistrations(revocation.running);
  const elements = createElements({ settings, isPurpose, revocation, isAlive });

  const assertAlive = (): void => {
    if (destroyed) throw new Error(DESTROYED);
  };

  /**
   * Removes the cookies of `purposes`. On a page that refuses cookies (an opaque origin), the error
   * is rethrown and the revocation goes on.
   */
  const removeCookies = (purposes: readonly string[]): void => {
    const matchers = purposes.flatMap((id) => settings.cookies.get(id) ?? []);
    if (matchers.length === 0) return;
    callGuarded(() => {
      deleteCookies((name) => matchers.some((matches) => matches(name)));
    });
  };

  /**
   * Activates the granted elements and runs the granted registrations, while `snapshot` is still
   * the state of the manager: code run here may decide again.
   */
  const activateGranted = (snapshot: ConsentSnapshot): void => {
    const { status } = snapshot;
    const current = (): boolean =>
      !revocation.reloading() && !destroyed && consent.getSnapshot() === snapshot;
    if (elements.activateGranted(status, current)) registrations.runGranted(status, current);
  };

  /** Applies `snapshot` to the page, from what was applied last. */
  const apply = (snapshot: ConsentSnapshot): void => {
    const { status } = snapshot;
    const previous = applied;
    applied = status;
    const revoked = ids.filter((id) => previous[id] === 'granted' && status[id] !== 'granted');
    elements.prune();
    elements.blockUngranted(status, previous);
    registrations.stopUngranted(status);
    // The first time, every purpose not granted: a grant may have expired before the connection.
    removeCookies(swept ? revoked : ids.filter((id) => status[id] !== 'granted'));
    swept = true;
    // A cleanup may have destroyed the instance, whose owner no longer expects onRevoke.
    if (destroyed) return;
    if (revoked.length > 0) revocation.revoke(revoked);
    activateGranted(snapshot);
    if (consent.getSnapshot() === snapshot) elements.showPlaceholders();
  };

  /**
   * Applies the current state of the manager until it holds still. A call made while applying,
   * by code of the application or by a notification it caused, is folded into the loop.
   */
  const reconcile = (): void => {
    requests += 1;
    if (reconciling) return;
    reconciling = true;
    try {
      let handled: number;
      let snapshot: ConsentSnapshot;
      do {
        handled = requests;
        snapshot = consent.getSnapshot();
        apply(snapshot);
      } while (!destroyed && (requests !== handled || consent.getSnapshot() !== snapshot));
    } finally {
      reconciling = false;
    }
  };

  const scanRoot = (root: ParentNode): void => {
    elements.scan(root, consent.getSnapshot().status);
    reconcile();
  };

  const onReady = (): void => {
    if (!destroyed) scanRoot(document);
  };

  if (inBrowser) {
    // Subscribed after the first reconciliation, so that a failure leaves nothing behind; a
    // decision made by code it runs is applied by its loop.
    if (document.readyState === 'loading') {
      reconcile();
      document.addEventListener('DOMContentLoaded', onReady);
    } else {
      scanRoot(document);
    }
    unsubscribe = consent.subscribe(reconcile);
  }

  return Object.freeze({
    scan: (root?: unknown): void => {
      assertAlive();
      if (root !== undefined && !isParentNode(root)) throw new TypeError(ROOT);
      if (inBrowser) scanRoot(root ?? document);
    },
    onGranted: (purpose: unknown, fn: unknown): (() => void) => {
      assertAlive();
      if (typeof purpose !== 'string' || !isPurpose(purpose)) {
        throw new RangeError(`[lgpder] Unknown purpose: ${describeItem(purpose)}.`);
      }
      if (typeof fn !== 'function') throw new TypeError('[lgpder] "fn" must be a function.');
      if (!inBrowser) return ignore;
      const cancel = registrations.add(purpose, fn as () => unknown);
      reconcile();
      return cancel;
    },
    wouldReload: (choices: unknown): boolean => {
      assertAlive();
      if (!isPlainObject(choices)) throw new TypeError('[lgpder] Choices must be a plain object.');
      const { status } = consent.getSnapshot();
      const revoked: string[] = [];
      for (const [id, value] of Object.entries(choices)) {
        if (!isPurpose(id)) {
          throw new RangeError(`[lgpder] Unknown purpose: ${JSON.stringify(id)}.`);
        }
        if (value !== undefined && value !== 'granted' && value !== 'denied') {
          throw new TypeError(
            `[lgpder] The choice for ${JSON.stringify(id)} must be "granted" or "denied".`,
          );
        }
        if (value === 'denied' && status[id] === 'granted') revoked.push(id);
      }
      return revocation.wouldReload(revoked);
    },
    destroy: (): void => {
      if (destroyed) return;
      destroyed = true;
      unsubscribe?.();
      if (!inBrowser) return;
      document.removeEventListener('DOMContentLoaded', onReady);
      registrations.clear();
      elements.clear();
    },
  });
}
