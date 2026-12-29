export type SnapshotReason = 'save' | 'auto' | 'manual' | 'external' | 'agent' | 'restore' | 'reopened' | 'folder'

export interface DocumentVersion {
  id: number
  created: number
  reason: SnapshotReason
  bytes: number
}

export interface GitVersion {
  id: string
  created: number
  reason: 'git'
  subject: string
}

export interface WatchedFolder {
  path: string
  status: 'scanning' | 'watching' | 'paused' | 'error'
}

export interface HistoryLimits {
  days: number
  mib: number
  enabled: boolean
}

export interface VersionList {
  versions: DocumentVersion[]
  limits: HistoryLimits
}
