/**
 * The `data-consent` elements an instance handles: finding them, blocking and activating them as
 * the status of their purposes changes, and showing the placeholders of the blocked iframes.
 */

import type { ConsentStatus } from '../index.ts';
import { callGuarded } from '../internal/index.ts';
import {
  activatedPurposes,
  activateScript,
  blockEmbed,
  createEntry,
  findBlocked,
  findUnblocked,
  hasScriptAddress,
  loadEmbed,
  purposesOf,
  removePlaceholder,
  showPlaceholder,
  type EmbedEntry,
  type Entry,
} from './blocking.ts';
import { detectIntegration } from './catalog.ts';
import type { Settings } from './options.ts';
import type { Revocation } from './revocation.ts';

const PLACEHOLDER = '[lgpder] "renderPlaceholder" must return an element.';

/** `Node.ELEMENT_NODE`, without reading the global `Node`. */
const ELEMENT_NODE = 1;

/** Status of each purpose, as in a snapshot of the manager. */
type Status = Readonly<Record<string, ConsentStatus>>;

/** What the elements of an instance need from it. */
export interface ElementsContext {
  readonly settings: Settings;
  /** Whether a token of `data-consent` is a configured purpose. */
  readonly isPurpose: (id: string) => boolean;
  readonly revocation: Revocation;
  /** Whether the instance was not destroyed. */
  readonly isAlive: () => boolean;
}

/** The handled elements of an instance. */
export interface Elements {
  /**
   * Handles the blocked elements under `root` not yet seen, records the purposes of the scripts
   * already activated on this page and, with `debug`, warns about the scripts that run without
   * consent.
   */
  readonly scan: (root: ParentNode, status: Status) => void;
  /** Drops the entries whose node left the document, and the activated scripts, which are done. */
  readonly prune: () => void;
  /**
   * Blocks again the iframes and images that lost a purpose. Content loaded by a placeholder,
   * without consent, stays until one of its purposes is denied.
   */
  readonly blockUngranted: (status: Status, previous: Status) => void;
  /**
   * Activates the granted elements, while `current()`: code run here may decide again.
   *
   * @returns Whether every element was visited, so `current()` held until the end.
   */
  readonly activateGranted: (status: Status, current: () => boolean) => boolean;
  /**
   * Calls the renderer once per block of each iframe, whatever it does. When it throws or returns
   * something other than an element, nothing is inserted and the error is rethrown. An iframe with
   * a javascript: data-src gets no placeholder, whose buttons would do nothing.
   */
  readonly showPlaceholders: () => void;
  /** Removes the placeholders and forgets every element; loaded content stays. */
  readonly clear: () => void;
}

/** Whether `value` is an element, also one from another realm. */
function isElement(value: unknown): value is Element {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { readonly nodeType?: unknown }).nodeType === ELEMENT_NODE
  );
}

/** The handled elements of an instance. */
export function createElements(context: ElementsContext): Elements {
  const { settings, isPurpose, revocation, isAlive } = context;
  const { warn } = settings;
  const { running } = revocation;
  // Every node the layer handled, including the ones it inserted, so that a scan skips them.
  const states = new WeakMap<Element, Entry>();
  // Handled elements still in the document, pruned on each scan and reconciliation.
  let known: Entry[] = [];
  // Scripts and refused iframes already reported by the debug warnings.
  const reported = new WeakSet<Element>();

  const isGranted = (entry: Entry, status: Status): boolean =>
    entry.valid && entry.purposes.every((id) => status[id] === 'granted');

  /** Warns, once per element, about an iframe refused for its javascript: data-src. */
  const reportRefused = (entry: EmbedEntry): void => {
    if (reported.has(entry.node)) return;
    reported.add(entry.node);
    warn(
      `[lgpder] data-consent="${entry.purposes.join(' ')}" has a javascript: data-src; it stays blocked.`,
    );
  };

  /** Whether `element` is still the blocked node of `entry`, in a live instance. */
  const isBlocked = (entry: EmbedEntry, element: Element): boolean =>
    isAlive() && !entry.active && entry.node === element;

  /** Loads only this iframe, without a decision, unless it changed since its placeholder. */
  const load = (entry: EmbedEntry, element: Element): void => {
    if (revocation.reloading() || !isBlocked(entry, element)) return;
    if (loadEmbed(entry)) entry.loaded = true;
    else reportRefused(entry);
  };

  /**
   * Warns, once per script, about the scripts under `root` that run without consent: the ones of
   * known integrations without data-consent, and the ones with data-consent but without
   * `type="text/plain"`.
   */
  const warnUnblocked = (root: ParentNode): void => {
    for (const script of root.querySelectorAll<HTMLScriptElement>(
      'script[src]:not([data-consent])',
    )) {
      if (reported.has(script)) continue;
      reported.add(script);
      const { src } = script;
      const integration = detectIntegration(src);
      if (integration !== undefined) {
        warn(`[lgpder] Script of the "${integration}" integration has no data-consent: ${src}.`);
      }
    }
    for (const script of findUnblocked(root)) {
      if (reported.has(script)) continue;
      reported.add(script);
      warn(
        `[lgpder] data-consent="${purposesOf(script).join(' ')}" is on a script without type="text/plain"; it runs without consent.`,
      );
    }
  };

  return {
    scan: (root, status) => {
      for (const element of findBlocked(root)) {
        if (states.has(element)) continue;
        const entry = createEntry(element, isPurpose);
        states.set(element, entry);
        known.push(entry);
        const attribute = entry.purposes.join(' ');
        if (!entry.valid) {
          warn(
            `[lgpder] data-consent="${attribute}" names an unknown purpose or none; it stays blocked.`,
          );
        } else if (entry.active && !isGranted(entry, status)) {
          warn(
            `[lgpder] data-consent="${attribute}" was loaded before consent; it is blocked again.`,
          );
        } else if (entry.kind === 'embed' && hasScriptAddress(entry.node)) {
          reportRefused(entry);
        }
      }
      for (const id of activatedPurposes()) running.add(id);
      if (settings.debug) warnUnblocked(root);
    },
    prune: () => {
      known = known.filter((entry) => {
        if (entry.node.isConnected) return entry.kind === 'embed' || !entry.active;
        states.delete(entry.node);
        if (entry.kind === 'embed') removePlaceholder(entry);
        return false;
      });
    },
    blockUngranted: (status, previous) => {
      const deniedNow = (id: string): boolean =>
        status[id] === 'denied' && previous[id] !== 'denied';
      for (const entry of known) {
        if (entry.kind !== 'embed' || !entry.active) continue;
        if (isGranted(entry, status)) {
          entry.loaded = false;
        } else if (!entry.loaded || entry.purposes.some(deniedNow)) {
          states.set(blockEmbed(entry), entry);
        }
      }
    },
    activateGranted: (status, current) => {
      for (const entry of known) {
        if (!current()) return false;
        if (entry.active || !isGranted(entry, status)) continue;
        if (entry.kind === 'embed') {
          if (!loadEmbed(entry)) reportRefused(entry);
        } else {
          // Before inserting: an inline script runs on insertion and may revoke at once.
          for (const id of entry.purposes) running.add(id);
          activateScript(entry);
        }
      }
      return true;
    },
    showPlaceholders: () => {
      const { renderPlaceholder } = settings;
      if (renderPlaceholder === undefined) return;
      for (const entry of known) {
        if (!isAlive()) return; // by onRevoke, by code activated just now or by the renderer
        if (entry.kind !== 'embed' || entry.active || !entry.valid || entry.rendered) continue;
        if (entry.node.localName !== 'iframe') continue;
        if (hasScriptAddress(entry.node)) {
          reportRefused(entry);
          continue;
        }
        entry.rendered = true;
        const element = entry.node as HTMLIFrameElement;
        const context = Object.freeze({
          element,
          purposes: entry.purposes,
          load: (): void => {
            load(entry, element);
          },
        });
        callGuarded(() => {
          const placeholder: unknown = renderPlaceholder(context);
          if (!isElement(placeholder)) throw new TypeError(PLACEHOLDER);
          if (isBlocked(entry, element)) showPlaceholder(entry, placeholder);
        });
      }
    },
    clear: () => {
      for (const entry of known) if (entry.kind === 'embed') removePlaceholder(entry);
      known = [];
    },
  };
}
