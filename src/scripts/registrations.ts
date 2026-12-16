/** The functions of the application registered with `onGranted`, and their cleanups. */

import type { ConsentStatus } from '../index.ts';
import { callGuarded } from '../internal/index.ts';

/** A function registered with `onGranted`. */
interface Registration {
  readonly purpose: string;
  readonly fn: () => unknown;
  /** Cleanup returned by the last run, pending until the purpose stops being granted. */
  cleanup: (() => unknown) | undefined;
  /** Whether it ran without returning a cleanup, so it never runs again. */
  spent: boolean;
}

/** The registrations of an instance. */
export interface Registrations {
  /**
   * Registers `fn` for `purpose`, without running it.
   *
   * @returns Function that cancels the registration and calls the pending cleanup.
   */
  readonly add: (purpose: string, fn: () => unknown) => () => void;
  /** Calls the pending cleanups of the purposes that are no longer granted. */
  readonly stopUngranted: (status: Readonly<Record<string, ConsentStatus>>) => void;
  /** Runs the registrations of the granted purposes that are not running, while `current()`. */
  readonly runGranted: (
    status: Readonly<Record<string, ConsentStatus>>,
    current: () => boolean,
  ) => void;
  /** Drops every registration and calls the pending cleanups. */
  readonly clear: () => void;
}

/**
 * The registrations of an instance.
 *
 * @param running - Purposes that left code running on this page: a function without cleanup adds
 * its purpose.
 */
export function createRegistrations(running: Set<string>): Registrations {
  const registrations = new Set<Registration>();

  /** Runs a registration whose purpose is granted. */
  const run = (registration: Registration): void => {
    const cleanup = callGuarded(registration.fn);
    if (typeof cleanup !== 'function') {
      registration.spent = true;
      running.add(registration.purpose);
    } else if (registrations.has(registration)) {
      registration.cleanup = cleanup as () => unknown;
    } else {
      callGuarded(cleanup as () => unknown); // cancelled while running
    }
  };

  return {
    add: (purpose, fn) => {
      const registration: Registration = { purpose, fn, cleanup: undefined, spent: false };
      registrations.add(registration);
      return (): void => {
        if (!registrations.delete(registration)) return;
        const { cleanup } = registration;
        registration.cleanup = undefined;
        if (cleanup !== undefined) callGuarded(cleanup);
      };
    },
    stopUngranted: (status) => {
      for (const registration of registrations) {
        const { cleanup } = registration;
        if (cleanup === undefined || status[registration.purpose] === 'granted') continue;
        registration.cleanup = undefined;
        callGuarded(cleanup);
      }
    },
    runGranted: (status, current) => {
      for (const registration of registrations) {
        if (!current()) return;
        const { spent, cleanup, purpose } = registration;
        if (!spent && cleanup === undefined && status[purpose] === 'granted') run(registration);
      }
    },
    clear: () => {
      const pending = [...registrations];
      registrations.clear();
      for (const { cleanup } of pending) if (cleanup !== undefined) callGuarded(cleanup);
    },
  };
}
