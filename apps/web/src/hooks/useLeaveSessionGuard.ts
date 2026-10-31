import { useCallback, useContext } from "react";
import {
  UNSAFE_DataRouterContext,
  useBlocker,
  type Blocker,
  type BlockerFunction,
} from "react-router-dom";

export interface LeaveSessionGuard {
  /** True while a navigation out of the session's area is held back. */
  blocked: boolean;
  /** Lets the held navigation continue (call once signed out). */
  proceed: () => void;
  /** Drops the held navigation and stays where the operator was. */
  stay: () => void;
}

const UNBLOCKED: Blocker = {
  state: "unblocked",
  reset: undefined,
  proceed: undefined,
  location: undefined,
};

/** Fallback used outside a data router, where `useBlocker` would throw. */
function useNoBlocker(): Blocker {
  return UNBLOCKED;
}

/**
 * Holds back navigation that would leave a signed-in area (e.g. the Back
 * button from the Backoffice to the organization picker), so the caller can
 * ask whether to sign out instead of leaving the session silently open.
 *
 * A router consults only one blocker at a time, so use this only where no
 * other blocker (such as `useUnsavedChangesGuard`) can be mounted.
 */
export function useLeaveSessionGuard(
  active: boolean,
  isInside: (pathname: string) => boolean,
): LeaveSessionGuard {
  const inDataRouter = useContext(UNSAFE_DataRouterContext) !== null;
  const useSelectedBlocker = inDataRouter ? useBlocker : useNoBlocker;

  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) =>
      active && isInside(currentLocation.pathname) && !isInside(nextLocation.pathname),
    [active, isInside],
  );
  const blocker = useSelectedBlocker(shouldBlock);

  const proceed = useCallback(() => blocker.proceed?.(), [blocker]);
  const stay = useCallback(() => blocker.reset?.(), [blocker]);

  return { blocked: blocker.state === "blocked", proceed, stay };
}
