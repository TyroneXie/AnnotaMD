import equal from 'deep-equal'
import type { AnnotaMDCommentRecord as Comment } from '@shared/types/comments'

// Reconcile against the last acknowledged version. An edit racing a deletion
// or a different edit of the same message needs a human decision.
function mergeById<T extends { id: string }>(
  base: T[],
  local: T[],
  remote: T[],
  mergeBoth?: (old: T, left: T, right: T) => T | undefined
): T[] | undefined {
  const originals = new Map(base.map(item => [item.id, item]))
  const ours = new Map(local.map(item => [item.id, item]))
  const theirs = new Map(remote.map(item => [item.id, item]))
  const result: T[] = []
  for (const id of new Set([...ours.keys(), ...theirs.keys()])) {
    const old = originals.get(id)
    const left = ours.get(id)
    const right = theirs.get(id)
    if (equal(left, old)) {
      if (right) result.push(right)
    } else if (equal(right, old) || equal(left, right)) {
      if (left) result.push(left)
    } else {
      if (!old || !left || !right) return
      const merged = mergeBoth?.(old, left, right)
      if (!merged) return
      result.push(merged)
    }
  }
  return result
}

export const mergeComments = (base: Comment[], local: Comment[], remote: Comment[]): Comment[] | undefined =>
  mergeById(base, local, remote, (old, left, right) => {
    const { replies: original, updatedAt: _time, ...initial } = old
    const { replies: ours, updatedAt: localTime, ...mine } = left
    const { replies: theirs, updatedAt: remoteTime, ...other } = right
    if (!equal(initial, mine) && !equal(initial, other) && !equal(mine, other)) return
    const replies = mergeById(original, ours, theirs)
    if (!replies) return
    return {
      ...(equal(initial, mine) ? other : mine),
      updatedAt: Math.max(localTime, remoteTime),
      replies: replies.sort((a, b) => a.createdAt - b.createdAt)
    }
  })
