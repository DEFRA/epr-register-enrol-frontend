const ANSWERED_STATUSES = ['Completed', 'Submitted']

// One task for the sites and their BES evidence: queried if either part is,
// answered (the furthest status of the two) only when both are, not started
// only when neither has begun. Shared by the task list and the query task list
// so the two always show the same status.
export function combinedOrsBesStatus(overseasStatus, besStatus) {
  const parts = [overseasStatus ?? 'NotStarted', besStatus ?? 'NotStarted']
  if (parts.includes('Queried')) {
    return 'Queried'
  }
  // Both parts answered: the furthest status wins, so a locked application
  // whose sections are Submitted keeps its task viewable rather than falling
  // through to InProgress, which would lock it.
  if (parts.every((p) => ANSWERED_STATUSES.includes(p))) {
    return ANSWERED_STATUSES[
      Math.max(...parts.map((p) => ANSWERED_STATUSES.indexOf(p)))
    ]
  }
  if (parts.every((p) => p === 'NotStarted')) {
    return 'NotStarted'
  }
  return 'InProgress'
}
