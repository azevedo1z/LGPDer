/** What a revocation does about the code the revoked purposes left running on the page. */

import { callGuarded } from '../internal/index.ts';
import type { Settings } from './options.ts';

/** Code left running on the page by the revoked purposes, and what the layer does about it. */
export interface Revocation {
  /** Purposes that left code running on this page, which only a reload stops. */
  readonly running: Set<string>;
  /** Whether a reload is scheduled: nothing else is activated meanwhile. */
  readonly reloading: () => boolean;
  /** Whether revoking `revoked` would reload the page. */
  readonly wouldReload: (revoked: readonly string[]) => boolean;
  /** Reports `revoked` to `onRevoke` and, if it left code running, reloads or warns. */
  readonly revoke: (revoked: readonly string[]) => void;
}

/**
 * The revocation policy of an instance: the reload is scheduled once, in a microtask.
 * When `canReload` refuses it, the schedule is dropped, so that a later revocation tries again, and
 * `resume` applies the state held back meanwhile.
 *
 * @param isAlive - Whether the instance was not destroyed.
 * @param resume - Applies the current state of the manager again.
 */
export function createRevocation(
  settings: Settings,
  isAlive: () => boolean,
  resume: () => void,
): Revocation {
  const running = new Set<string>();
  let reloading = false;

  const needsReload = (revoked: readonly string[]): boolean =>
    revoked.some((id) => running.has(id));

  const reload = (): void => {
    if (!isAlive()) return;
    if (callGuarded(settings.canReload) === true) {
      location.reload();
      return;
    }
    reloading = false;
    settings.warn('[lgpder] Reload skipped: the revocation is not known to be saved.');
    resume();
  };

  return {
    running,
    reloading: () => reloading,
    wouldReload: (revoked) => settings.reload && needsReload(revoked),
    revoke: (revoked) => {
      const requiresReload = needsReload(revoked);
      const { onRevoke } = settings;
      if (onRevoke !== undefined) {
        const event = Object.freeze({ purposes: Object.freeze(revoked), requiresReload });
        callGuarded(() => {
          onRevoke(event);
        });
      }
      if (!requiresReload) return;
      if (!settings.reload) {
        settings.warn(
          `[lgpder] Revoked purposes left code running until a reload: ${revoked.join(', ')}.`,
        );
      } else if (!reloading) {
        reloading = true;
        // After every listener received the notification, so the storage has saved the revocation.
        queueMicrotask(reload);
      }
    },
  };
}
