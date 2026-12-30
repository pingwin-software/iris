/** Mirrors SystemUpdate in iris-api/openapi.yaml (states: internal/updater). */
export type SystemUpdateState =
  | 'idle'
  | 'requested'
  | 'downloading'
  | 'backing-up'
  | 'installing'
  | 'rolling-back'
  | 'succeeded'
  | 'rolled-back'
  | 'failed'

export interface SystemUpdate {
  /** False on the hosted system, which is never updated from the app. */
  enabled: boolean
  /** The updater has reported recently and can take a request. */
  online: boolean
  state: SystemUpdateState
  currentVersion: string
  availableVersion: string | null
  targetVersion: string | null
  checkedAt: string | null
  finishedAt: string | null
}

const BUSY: readonly SystemUpdateState[] = ['requested', 'downloading', 'backing-up', 'installing', 'rolling-back']

export function isUpdating(update: Pick<SystemUpdate, 'state'>): boolean {
  return BUSY.includes(update.state)
}
