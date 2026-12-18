/**
 * Durable Agent Team Host capability.
 *
 * The Host owns the append-only collaboration ledger and all Member lifecycle
 * effects. Session history and browser state are projections, never Team facts.
 * @module @ddvnguyen/moct-dsh-team-room
 */

import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { Context, Service, type Volatile } from '@deepseek-ai/cordis'
import { installModelSelection, type Agent, type AgentHandle, type ModelSelection } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import { DEFAULT_THREAD_SUMMARY_POLICY, SUMMARY_INPUT_TOKEN_CAP, SUMMARY_OUTPUT_TOKEN_CAP, THREAD_SEED_TOKEN_BUDGET, buildThreadSeed, estimateTokens, selectSummaryWindow, summaryDue, type SummaryMessageLine, type ThreadSeed, type ThreadSummaryPolicy } from './thread-summary.ts'
import { THREAD_CONTEXT_SEED_TOKEN_BUDGET, buildThreadContextSeed } from './thread-context-seed.ts'
import { buildThreadTreeSeed } from './thread-memory-tree.ts'
import { callThreadSummaryModel, type ThreadSummaryModelCall, type ThreadSummaryModelResult } from './thread-summary-model.ts'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-app-boot'
import type { CompactionEngine } from '@deepseek-ai/dsh-compaction'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { Session, SessionId, SessionLogOffset, type SessionEvent } from '@deepseek-ai/dsh-session'
// Brings the session-controller's `model/selection` event into the Session event map.
import type {} from '@deepseek-ai/dsh-api-session-controller/types'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-tools'
import type { SettingsPathOp } from '@deepseek-ai/dsh-settings'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import type {} from '@contexera/dsh-jev'
import { ATTACHMENT_MAX_BYTES, attachmentPayloadPath, attachmentsRoot, copyPathAttachment, pathAttachmentId, readAttachment, removeAttachment, sanitizeMediaType, sweepAttachmentCache, validatePathAttachment, writeRequestScopedAttachment } from './attachments.ts'
import { reportEnvironment } from './environment-check.ts'
import { HUMAN_PROFILE_DEFAULT_NAME, HUMAN_PROFILE_REPO_URL, HUMAN_PROFILE_SETTINGS_NAMESPACE, HUMAN_PROFILE_SETTINGS_SCHEMA, HUMAN_PROFILE_VERSION, assertValidHumanName, normalizeHumanName, parseLegacyHumanProfile, planLegacyAdoption, type LegacyHumanProfileFields } from './human-profile.ts'
import { humanAvatarsRoot, readHumanAvatar, removeHumanAvatar, writeHumanAvatar } from './human-avatar.ts'
import { createHumanUpdateChecker } from './human-update-check.ts'
import { AgentTeamInvariantError } from './invariant.ts'
import { createTeamContextManagement, TeamPressurePolicy, TEAM_CONTEXT_CODEC, TEAM_JUDGE_TIMEOUT_DEFAULT_MS, TEAM_PRESSURE_GATE_SCHEMA } from './context-continuity-host.ts'
import { CONTEXT_CONTINUITY_PROJECTION_KEY, DEFAULT_GATE_IDLE_MS, DEFAULT_GATE_TOKENS, anchorCandidates, anchorRejection, readContextTimeline, retainedPrice, type ContextProjectionConfig, type ContextProjectionState, type ContextTimelineItem, type ContextTimelineSource, type PressureGate, type SurfaceMeasurement, type TransitionPlan } from '@contexera/dsh-context-continuity'
import { TeamContextJudge, type TeamContextJudgeConfig } from './context-judge.ts'
import { AGENT_TEAM_PLUGIN_ID, isAgentTeamSource } from './context-source.ts'
import { boundaryByRef, carriedInputOf, checkpointByRef, checkpointRefFor, createTeamContextProjectionConfig, createTeamContextProjectionDefinition, foldTeamContextProjection, TeamContextProjectionHost } from './context-projection.ts'
import { cacheVerdict, type CacheVerdict } from './cache-verdict.ts'
import { AGENT_TEAM_HUMAN_MEMBER_ID, AgentTeamAssigneeNotInWorkspaceError, AgentTeamLedger, agentTeamHumanActor, type AgentTeamBindThreadSessionRequest, type AgentTeamDurableMemberResult } from './ledger.ts'
import { deepCopyCapabilities, memberMemoryDirectoryName, memberMemoryDirectoryPath, MemberRuntime, requiredTeamToolNames } from './member-runtime.ts'
import { memberInstances } from './member-instances.ts'
import { routeThreads } from './instance-router.ts'
import { UNLIMITED_WARM_LIMIT, warmDecision, type WarmLimit } from './warm-limit.ts'
import { MEMORY_READ_ONLY_TOOLS, memoryRevision, seatMemoryGuard, seatMemoryStaleReason, type SeatMemoryStaleRefusal } from './seat-memory.ts'
import type { MemberSkillSelectionRef } from './member-skills.ts'
import { classifyRecoverableError, failureDetail, RecoveryCoordinator, type RecoveryFact } from './recovery.ts'
import { StoredSessionReadError, StoredSessionReader, sessionFailureOf } from './stored-session-reader.ts'
import { AgentTeamTurnRecorder } from './turn-recorder.ts'
import type { AgentTeamPoisonVerdict } from './poisoned-session.ts'
import { AgentTeamActivityFeed } from './activity-feed.ts'
import { agentTeamDomainSpec } from './spec.ts'
import { MoctOperationsTable } from './moct-table.ts'
import { TeamMemoryClient, TeamMemoryError, type TeamMemoryScope, type TeamMemorySearchResult, type TeamMemoryRecord } from './team-memory.ts'
import { TeamMemoryHuman, memoryOutcome, type TeamMemoryHumanContext } from './team-memory-human.ts'
import type {
  AgentTeamMemoryActRequest, AgentTeamMemoryListRequest, AgentTeamMemoryOutcome, AgentTeamMemoryRecordRequest, AgentTeamMemoryRecordView,
  AgentTeamMemorySettingsRequest, AgentTeamMemoryWorkspaceRequest, TeamMemorySettings, TeamMemoryUsage, TeamMemoryVersion,
} from './types/memory.ts'
import { formatTeamTimestamp } from './time-format.ts'
import type {
  AgentTeamAddMemberRequest,
  AgentTeamAddMemberResult,
  AgentTeamAgentMember,
  AgentTeamAgentMemberStatus,
  AgentTeamMemberInstanceStatus,
  AgentTeamArchiveChannelRequest,
  AgentTeamArchiveChannelResult,
  AgentTeamArchiveMemberRequest,
  AgentTeamArchiveMemberResult,
  AgentTeamChangeScope,
  AgentTeamChangesRequest,
  AgentTeamChangesResult,
  AgentTeamActivity,
  AgentTeamMemberActivityRequest,
  AgentTeamMemberActivityResult,
  AgentTeamClaimList,
  AgentTeamClaimRequest,
  AgentTeamClaimResult,
  AgentTeamClientMemberStatus,
  AgentTeamContextCheckpointRef,
  AgentTeamContextJudgeRequest,
  AgentTeamContextJudgeResult,
  AgentTeamAttachmentId,
  AgentTeamModelSelection,
  AgentTeamCreateChannelRequest,
  AgentTeamCreateChannelResult,
  AgentTeamEnvironmentRequest,
  AgentTeamEnvironmentResult,
  AgentTeamGetAttachmentRequest,
  AgentTeamGetAttachmentResult,
  AgentTeamGetHumanAvatarRequest,
  AgentTeamGetHumanAvatarResult,
  AgentTeamHumanProfileRequest,
  AgentTeamHumanProfileResult,
  AgentTeamPutHumanAvatarRequest,
  AgentTeamPutHumanAvatarResult,
  AgentTeamRemoveHumanAvatarRequest,
  AgentTeamRemoveHumanAvatarResult,
  AgentTeamInbox,
  AgentTeamInboxRequest,
  AgentTeamJoinChannelRequest,
  AgentTeamJoinChannelResult,
  AgentTeamJoinWorkspaceRequest,
  AgentTeamJoinWorkspaceResult,
  AgentTeamLeaveWorkspaceRequest,
  AgentTeamLeaveWorkspaceResult,
  AgentTeamHumanActor,
  AgentTeamMemberActor,
  AgentTeamMessageAttachment,
  AgentTeamMemberEffect,
  AgentTeamMemberId,
  AgentTeamMessage,
  AgentTeamMemberResult,
  AgentTeamMembersRequest,
  AgentTeamResolveTaskRefsRequest,
  AgentTeamResolveTaskRefsResult,
  AgentTeamResolveThreadRefsRequest,
  AgentTeamResolveThreadRefsResult,
  AgentTeamResolveMessageRefsRequest,
  AgentTeamResolveMessageRefsResult,
  AgentTeamTaskRef,
  AgentTeamThreadRef,
  AgentTeamOperation,
  AgentTeamOperationReceipt,
  AgentTeamPromoteThreadRequest,
  AgentTeamPromoteThreadResult,
  AgentTeamPutAttachmentRequest,
  AgentTeamPutAttachmentResult,
  AgentTeamRecoverMemberRequest,
  AgentTeamRecoverMemberResult,
  AgentTeamClearMemberContextRequest,
  AgentTeamClearMemberContextResult,
  AgentTeamRolloverSessionRequest,
  AgentTeamDmRequest,
  AgentTeamDmResult,
  AgentTeamCommentDocRequest,
  AgentTeamCreateDocRequest,
  AgentTeamCreatePlanRequest,
  AgentTeamCreateDocResult,
  AgentTeamDocCommentResult,
  AgentTeamDocNoticeResult,
  AgentTeamPlanStatus,
  AgentTeamAnswerDecisionRequest,
  AgentTeamAskDecisionRequest,
  AgentTeamDecisionNoticeResult,
  AgentTeamDecisionRecordsRequest,
  AgentTeamDecisionRecordsResult,
  AgentTeamDecisionRequest,
  AgentTeamDecisionView,
  AgentTeamDecisionsRequest,
  AgentTeamDecisionsResult,
  AgentTeamWithdrawDecisionRequest,
  AgentTeamDocRequest,
  AgentTeamDocsRequest,
  AgentTeamDocsResult,
  AgentTeamDocView,
  AgentTeamReviewDocRequest,
  AgentTeamResolveCommentRequest,
  AgentTeamResolveCommentResult,
  AgentTeamResolveDocCommentRequest,
  AgentTeamResolveDocCommentResult,
  AgentTeamDocSectionHistory,
  AgentTeamDocSectionHistoryRequest,
  AgentTeamSubmitDocRequest,
  AgentTeamWriteDocSectionRequest,
  AgentTeamWriteDocSectionResult,
  AgentTeamOperationId,
  AgentTeamRemoveChannelMemberRequest,
  AgentTeamRemoveChannelMemberResult,
  AgentTeamRequestId,
  AgentTeamRemoveMemberRequest,
  AgentTeamRemoveMemberResult,
  AgentTeamReplyRequest,
  AgentTeamReplyResult,
  AgentTeamSendMessageRequest,
  AgentTeamSendMessageResult,
  AgentTeamCreateTaskRequest,
  AgentTeamCreateTaskResult,
  AgentTeamUpdateTaskRequest,
  AgentTeamCreateStatusRequest,
  AgentTeamUpdateStatusRequest,
  AgentTeamArchiveStatusRequest,
  AgentTeamStatusResult,
  AgentTeamUpdateTaskResult,
  AgentTeamSetHumanProfileRequest,
  AgentTeamSetHumanProfileResult,
  AgentTeamSetMemberStateRequest,
  AgentTeamStatus,
  AgentTeamTask,
  AgentTeamTaskRequest,
  AgentTeamTaskResult,
  AgentTeamThreadAttentionRequest,
  AgentTeamThreadAttentionResult,
  AgentTeamThreadAttentionStatus,
  AgentTeamThreadHistory,
  AgentTeamThreadHistoryRequest,
  AgentTeamThreadReadRequest,
  AgentTeamThreadReadResult,
  AgentTeamContextAdvice,
  AgentTeamMemberDiagnostic,
  AgentTeamThreadObservations,
  AgentTeamThreadObservationsRequest,
  AgentTeamUpdateChannelRequest,
  AgentTeamUpdateChannelResult,
  AgentTeamUpdateMemberRequest,
  AgentTeamUpdateMemberResult,
  AgentTeamView,
  AgentTeamSessionRun,
  AgentTeamChannelRef,
  AgentTeamThreadSessionBinding,
  AgentTeamViewRequest,
  AgentTeamThreadReplyStat,
  AgentTeamThreadTurnFailure,
  AgentTeamThreadSessionRuns,
  AgentTeamThreadSummaryCommittedData,
  AgentTeamRoomActivityRequest,
  AgentTeamRoomActivityResult,
  AgentTeamWorkspaceActivity,
  AgentTeamWorkspaceActivityRequest,
  AgentTeamColdFallback,
  AgentTeamResumeMemberSessionResult,
  AgentTeamForkMemberSessionResult,
  AgentTeamIssueView,
  AgentTeamIssueViewRequest,
} from './types.ts'

export { agentTeamDomainSpec, agentTeamOperationSchema } from './spec.ts'
function requiredEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} must be set when MOCT_TEAM_URL is set`)
  return value
}

export type * from './types.ts'
export { AGENT_TEAM_HUMAN_HANDLE, AGENT_TEAM_HUMAN_MEMBER_ID, AGENT_TEAM_INITIALIZE_REQUEST_ID } from './ledger.ts'
export { HUMAN_PROFILE_DEFAULT_NAME, HUMAN_PROFILE_REPO_URL, HUMAN_PROFILE_SETTINGS_NAMESPACE, HUMAN_PROFILE_SETTINGS_SCHEMA, HUMAN_PROFILE_VERSION, assertValidHumanName, normalizeHumanName } from './human-profile.ts'
export { humanAvatarsRoot } from './human-avatar.ts'
export { AGENT_TEAM_TOOL_NAMES } from './member-runtime.ts'
export { decisionAnswersText } from './team-decisions.ts'
export { isPlanningPhase } from './issue-view.ts'
export { TEAM_MEMORY_HOMES, TEAM_MEMORY_STATUSES, TEAM_MEMORY_TYPES, TeamMemoryClient, TeamMemoryError } from './team-memory.ts'
export { TeamMemoryHuman, memoryOutcome } from './team-memory-human.ts'
export type { TeamMemoryHumanContext } from './team-memory-human.ts'
export type { TeamMemoryGetResult, TeamMemoryNearMatch, TeamMemoryNoteInput, TeamMemoryNoteResult, TeamMemoryRecord, TeamMemoryScope, TeamMemorySearchInput, TeamMemorySearchResult } from './team-memory.ts'

/** Process-stable marker carried by the final Team message tool definition. */
export const AGENT_TEAM_PRESET_MARKER = Symbol.for('@wowyuarm/dsh-agent-team.preset')


const INBOX_NOTICE_SUMMARY = 'Team Inbox has unread work.'
/** Multi-instance (contract v2): what slot 0 is told when other slots took part of the seat's Inbox. */
const SLOT_ZERO_NOTE = 'You are the main instance (slot 0) of a multi-instance seat. Other unread Threads in your Inbox are being handled by your seat\'s other instances; work only on the Threads listed above.'
/** An extra slot that stays idle this long ends; its Thread bindings stay, and it respawns on the next message. */
const SLOT_IDLE_END_MS = 15 * 60 * 1000
const slotKey = (memberId: AgentTeamMemberId, slot: number): string => `${memberId}#${slot}`
const routeKey = (memberId: AgentTeamMemberId, threadRef: AgentTeamThreadRef): string => `${memberId}|${threadRef}`
const RECOVERY_NOTICE_SUMMARY = 'Recovery: continue your interrupted work.'
/** The scheduled digest wake; its own summary so it is distinguishable from Inbox and recovery notices. */
const DIGEST_NOTICE_SUMMARY = 'Scheduled team digest.'
const DIGEST_CHANNEL_DEFAULT = 'team-digest'
const DIGEST_DAILY_AT = /^([01]\d|2[0-3]):([0-5]\d)$/
/**
 * The longest delay `setTimeout` honours: a larger one is clamped to 1 ms by
 * Node, which would turn a mis-set interval into a continuous wake loop. 35,791
 * minutes is the last whole minute that still fits, so the setting is capped
 * there rather than silently shortened at arm time.
 */
const DIGEST_INTERVAL_MINUTES_MAX = 35_791
const DIGEST_TIMER_MAX_MS = 2_147_483_647
const ORPHANED_MEMBER_DIAGNOSTIC = 'Member preset composition was lost after a reload; its tools are unavailable. Resume rebuilds the member in place.'

/**
 * A preset mount/validation failure during activation, carrying its own class
 * so the activation diagnostic can route preset-composition failures (the
 * install/runtime split failure mode) without matching message text.
 */
class PresetCompositionError extends Error {
  constructor(message: string, options: ErrorOptions) {
    super(message, options)
    this.name = 'PresetCompositionError'
  }
}

/** Longest accepted model-supplied checkpoint display name. */
const MAX_CHECKPOINT_NAME_CHARS = 120
/** Default and maximum number of timeline items one query returns. */
const DEFAULT_TIMELINE_LIMIT = 12
/** The widest timeline window there is; the ref gate reads at this width so no printed ref is unreachable. */
export const MAX_TIMELINE_LIMIT = 24
/**
 * Archived generations the timeline and seed resolution walk: the timeline
 * reads this many ancestors behind the current generation, and the seed guard
 * resolves a cited ref through the same depth, so the two surfaces cannot
 * disagree about where history ends.
 */
const MAX_TIMELINE_ANCESTORS = 8
/** Product pressure budget constants (see docs/team-collaboration/README.md). */
const CONTEXT_HARD_LIMIT_CAP = 256_000
const CONTEXT_HANDOFF_AT_CAP = 200_000
const CONTEXT_HANDOFF_RESERVE = 8_000
const CONTEXT_SAFE_OUTPUT_RESERVE = 16_000
/**
 * Usage at or above which an acknowledged acceptance advises a fresh
 * rollover instead of keeping the context; capped by the route's effective
 * handoff budget so narrow routes get a proportionally earlier boundary.
 */
const ACCEPT_TASK_BOUNDARY_THRESHOLD = 128_000

/** One live invalidation subscription, restricted to its declared scope. */
interface ChangeWaiter {
  readonly scope: AgentTeamChangeScope | undefined
  wake(version: number): void
}

/**
 * Why one Inbox wake ran. The business identity that caused it — the committed
 * operation with its request id, or the lifecycle step rederiving the same
 * durable facts — stays separate from the delivery attempt the wake spends: a
 * retry after a failed wake is a new attempt over the same facts, never a new
 * request. A lifecycle cause names the previous Session when the line covers a
 * transition, so both generations stay locatable.
 */
type NotificationCause =
  | { readonly kind: 'commit'; readonly receipt: AgentTeamOperationReceipt; readonly operationKind: AgentTeamOperation['kind'] }
  | { readonly kind: 'transition'; readonly requestId: AgentTeamRequestId; readonly previousSessionId: SessionId }
  | { readonly kind: 'activation'; readonly previousSessionId?: SessionId }
  | { readonly kind: 'running' }

/**
 * The ledger's assignee refusal becomes the typed Remote error; anything else
 * rethrows unchanged. Both Task write seams call it, so a new assignee failure
 * shape cannot reach the Client as an untyped error from one seam only.
 */
function assignableRemoteError(error: unknown): unknown {
  if (!(error instanceof AgentTeamAssigneeNotInWorkspaceError)) return error
  return new RemoteError('team/member-not-in-workspace', error.message, { memberId: error.memberId, channelRef: error.channelRef, reason: error.reason })
}

function sameChangeScope(left: AgentTeamChangeScope, right: AgentTeamChangeScope): boolean {
  if (left.kind === 'workspace' && right.kind === 'workspace') return left.workspaceId === right.workspaceId
  if (left.kind === 'channel' && right.kind === 'channel') return left.channelRef === right.channelRef
  if (left.kind === 'thread' && right.kind === 'thread') return left.threadRef === right.threadRef
  if (left.kind === 'presence' && right.kind === 'presence') return left.workspaceId === right.workspaceId
  if (left.kind === 'activity' && right.kind === 'activity') return left.workspaceId === right.workspaceId
  return false
}

/** Mark the preset's `team_message` definition as an Agent Team consumer. */
export function markAgentTeamPreset<T extends object>(definition: T): T {
  Object.defineProperty(definition, AGENT_TEAM_PRESET_MARKER, { value: true })
  return definition
}

/**
 * Whether the running dsh loads workspace packages from source via tsx.
 *
 * The Harness `tsconfig.base.json` maps `@deepseek-ai/*` package names onto
 * `src/` directories; tsx honors those paths, so a CLI launched with
 * `node --import tsx/esm apps/cli/src/bin.ts` imports `@deepseek-ai/dsh-scope`
 * from `src/index.ts` while a profile-installed bundle resolves the compiled
 * `lib/index.js` — two module instances with independent scope keys.
 */
export function isTsxDevMode(): boolean {
  const flags = [...process.execArgv]
  const nodeOptions = process.env.NODE_OPTIONS
  if (nodeOptions !== undefined) flags.push(...nodeOptions.split(/\s+/))
  return flags.some(flag => flag.includes('tsx'))
}

/**
 * The activation diagnostic for a dsh-scope module-instance mismatch.
 *
 * `agentPresets.mount` already rejected an unscoped context, so a scope key
 * the harness sees but this bundle does not can only mean the two sides
 * loaded different physical copies of `@deepseek-ai/dsh-scope`.
 */
export function teamPresetScopeMismatchMessage(tsxDevMode: boolean): string {
  if (tsxDevMode) {
    return 'selected preset is not team-enabled: the dsh CLI is running from source via tsx (tsconfig paths resolve @deepseek-ai/dsh-scope to src/), so the harness and this bundle load different module instances; start dsh with the compiled CLI instead (pnpm dsh, node apps/cli/lib/bin.js, or npx @deepseek-ai/dsh)'
  }
  return 'selected preset is not team-enabled: this bundle and the harness resolved different physical copies of @deepseek-ai/dsh-scope; run pnpm install in the profile directory so node_modules matches the lockfile, then restart'
}

export interface AgentTeamCommitted {
  readonly receipt: AgentTeamOperationReceipt
}

/**
 * A DM was durably recorded but its session injection could not run (no live
 * handle, or the wake itself failed). The recorded DM stays durable; the
 * sender should not blindly retry — the recipient recovers it through its DM
 * history once its session is live again.
 */
export class AgentTeamDmDeliveryError extends Error {
  constructor(readonly recipientMemberId: AgentTeamMemberId, readonly recipientHandle: string, message: string) {
    super(message)
    this.name = 'AgentTeamDmDeliveryError'
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentTeam: AgentTeam
  }

  interface Events {
    /** One new Team operation is durable and visible through Host projections. */
    'agent-team/committed'(event: AgentTeamCommitted): void
  }
}

/** Tool-side request for one context rollover; the Host validates without side effects. */
export interface AgentTeamNewContextToolRequest {
  readonly memberId: AgentTeamMemberId
  /** Selected checkpoint ref from `context_status`; absent means fresh. */
  readonly checkpointRef?: AgentTeamContextCheckpointRef
  readonly relatedFiles?: readonly { readonly path: string; readonly reason: string }[]
}

/** Tool-side validation outcome: which rollover mode a successful call will take. */
export interface AgentTeamNewContextToolOutcome {
  readonly mode: 'fresh' | 'from-checkpoint'
}

/** Tool-side request for one explicit checkpoint; the Host validates without side effects. */
export interface AgentTeamCheckpointToolRequest {
  readonly memberId: AgentTeamMemberId
  /** Provider-issued call id of this tool call; the stable ref derives from it. */
  readonly callId: string
  readonly name: string
}

/** Tool-side checkpoint validation outcome: the deterministic ref the result will carry. */
export interface AgentTeamCheckpointToolOutcome {
  readonly checkpointRef: AgentTeamContextCheckpointRef
  readonly name: string
}

/** Tool-side request for the bounded structural context timeline. */
export interface AgentTeamTimelineToolRequest {
  readonly memberId: AgentTeamMemberId
  readonly limit?: number
}

/** One structural timeline item: a checkpoint or boundary candidate with pricing. */
export interface AgentTeamTimelineItem {
  /** Opaque stable ref; the selection surface for `context_rollover.checkpointRef`. */
  readonly checkpointRef: string
  /** Semantic label: the model-supplied checkpoint name or boundary label. */
  readonly name: string
  /** Which structural source produced this item. */
  readonly source: 'agent' | 'team-boundary' | 'handoff' | 'compaction' | 'head'
  /** Approximate tokens a return would retain (the prefix through this anchor). */
  readonly retainedTokens: number
  /** Approximate tokens a return would discard (the suffix after this anchor). */
  readonly discardedTokens: number
  /**
   * Threads whose facts entered this Session's model context by this anchor
   * (delivered Team notices only — never unread ledger activity). Empty when
   * nothing attributable was delivered.
   */
  readonly affectedThreads: readonly string[]
  /** Whether `context_rollover` accepts this ref as a seed target. */
  readonly restorable: boolean
  /** When not restorable, the concise reason. */
  readonly reason?: string
  /** Session the candidate anchors in; present for non-current-generation sources. */
  readonly sourceSessionId?: SessionId
}

/** Tool-side timeline outcome: usage plus the bounded structural candidate list. */
export interface AgentTeamTimelineToolResult {
  readonly usageTokens: number
  readonly hardLimit: number
  readonly handoffAt: number
  readonly items: readonly AgentTeamTimelineItem[]
  /**
   * The unreadable ancestor that ended the lineage walk early, when one did:
   * history is complete through the last listed source and provably absent
   * beyond it. Never a Member-availability fact.
   */
  readonly incompleteFrom?: { readonly sessionId: SessionId; readonly reason: string }
}

/** One resolved checkpoint seed: the exact balanced prefix plus its source. */
interface CheckpointSeed {
  readonly checkpointRef: AgentTeamContextCheckpointRef
  /** Session the checkpoint was recorded in; the child's lineage parent. */
  readonly sourceSessionId: SessionId
  /** Exclusive end of the seed prefix: its exact length in the source log. */
  readonly sourceThroughSeq: SessionLogOffset
  /** Contiguous events from seq 0 through the checkpoint's completed turn. */
  readonly prefix: readonly SessionEvent[]
}

/**
 * Config of the Team Host row: the Human profile (see human-profile.ts), the
 * long-gap gate's thresholds, and the judge those thresholds are applied to.
 * The settings service derives every form from the owning plugin's Config, so
 * the profile is this plugin's own config rather than a section of its own.
 *
 * Every field here is volatile, and one rule follows from that: the settings
 * service offers a form only for volatile fields, so a non-volatile field would
 * be invisible AND unwritable — it would exist only in a deployment's patch
 * layer. The gate's thresholds were that kind of field until the deadline a
 * judge can answer within turned out to be a property of the endpoint rather
 * than of the bundle; they are volatile now, and the Host keeps one gate object
 * whose fields it refreshes in place, because the engine reads them per step.
 */
export interface Config {
  name: Volatile<string>
  avatarRef: Volatile<string | undefined>
  /** Long-gap gate thresholds; an omitted field keeps the engine's default. */
  readonly gate: TeamGateSettings
  /** The relatedness judge's own settings; a key here is what mounts it. */
  readonly jev: TeamJudgeSettings
  /** Poisoned-seat auto-recovery: default OFF (flag + card) until a deployment opts in. */
  readonly poisonRecovery: TeamPoisonRecoverySettings
  /** The scheduled Orchestrator digest: default OFF until a deployment opts in. */
  readonly digest: TeamDigestSettings
}

/**
 * The Host row's `digest` fields: the scheduled, report-only Orchestrator
 * digest. Every field is volatile like the rest of the row, so enabling the
 * digest or retiming it lands on the running Host without a restart — the
 * scheduler re-arms from the live values on every volatile update and after
 * every tick.
 */
export interface TeamDigestSettings {
  /** Whether the digest scheduler runs at all; default false. */
  readonly enabled: Volatile<boolean>
  /** Minutes between ticks — also the report window the digest prompt asks for; default 1440. */
  readonly intervalMinutes: Volatile<number>
  /** Optional daily fire time 'HH:MM' (local); when set it replaces the interval, the interval stays the report window. */
  readonly dailyAt: Volatile<string | undefined>
  /** Name of the Channel the digest is posted to; created when missing. Default: team-digest. */
  readonly channel: Volatile<string>
}

/** The Host row's `poisonRecovery` fields, as the settings service reads and writes them. */
export interface TeamPoisonRecoverySettings {
  /** Whether the threshold crossing auto-recovers the seat; default false. */
  readonly enabled: Volatile<boolean>
  /** Provider of the optional model swap before the fresh context; absent keeps the current route. */
  readonly provider: Volatile<string | undefined>
  /** Model id of the optional model swap before the fresh context; absent keeps the current route. */
  readonly model: Volatile<string | undefined>
}

/** The Host row's `gate` fields, as the settings service reads and writes them. */
export interface TeamGateSettings {
  /** At or above this context size the gate may hold a step. */
  readonly tokens: Volatile<number | undefined>
  /** A generation idle for at least this long counts as a long gap. */
  readonly idleMs: Volatile<number | undefined>
  /** How long one judgement may take before the step proceeds ungated. */
  readonly judgeTimeoutMs: Volatile<number | undefined>
}

/**
 * The gate object the pressure policy holds, refreshed in place rather than
 * replaced: the engine reads every threshold at the step it applies to, so
 * keeping the identity stable is what makes a settings edit change the policy
 * of a running Host. A field the row omits is written as undefined, which is
 * the engine's own signal to fall back to its default.
 *
 * The judge's budget is the exception, and its type says so: Team answers that
 * number, so it is never absent here. That is what lets the settings surface
 * print the budget without a fallback of its own — one resolution, and no way
 * for the number a Human reads to differ from the number the gate uses.
 */
type LivePressureGate = {
  -readonly [K in keyof PressureGate]: PressureGate[K]
} & { judgeTimeoutMs: number }

/** The Host row's `jev` fields, as the settings service reads and writes them. */
export interface TeamJudgeSettings {
  /** The API key itself; secret on read, and the switch that mounts the judge. */
  apiKey: Volatile<string | undefined>
  /** The environment variable holding the key, when it is not stated here. */
  apiKeyEnv: Volatile<string | undefined>
  /** The model id sent with every judgement. */
  model: Volatile<string | undefined>
  /** The endpoint base the judgements go to. */
  apiBase: Volatile<string | undefined>
}

/**
 * The judge's fields as one row form. Every one is volatile, because that is
 * what makes the settings service offer them and what lets a key written in the
 * Team settings surface mount the judge without restarting the Host; the key
 * alone is a secret, so a read reports that it is set and never its value.
 */
const TEAM_JUDGE_SETTINGS_SCHEMA = z.object({
  apiKey: z.string().role('secret').volatile().description('API key for the relatedness judge. Setting one enables jev-backed context management; clearing it disables it.'),
  apiKeyEnv: z.string().volatile().description('Environment variable holding the key, when the key is not stated here. Default: TYPESAFE_API_KEY'),
  model: z.string().volatile().description('Model id sent with every judgement. Default: the jev plugin\'s own default.'),
  apiBase: z.string().volatile().description('Endpoint base the judgements go to. Default: the jev plugin\'s own default.'),
})

/** How long a poisoned-seat auto-recovery waits for the errored generation to leave `running`. */
const POISON_AUTO_RECOVERY_IDLE_WAIT_MS = 60_000

/**
 * Task-11 item 2: poisoned-seat auto-recovery, default OFF. The threshold
 * crossing is the operator's decision by default — the diagnosis and the
 * Team-room card are the whole of it — which is why `enabled` reads false
 * until a deployment opts in. An opted-in deployment recovers at the crossing:
 * an optional swap to the configured route (the K model) followed by a fresh
 * context, whose renewal archives the poisoned Session's log untouched — no
 * log mutation, and no replay state travels into the new Session. Every field
 * is volatile, so the settings surface reaches the running Host without a
 * restart, like gate and jev.
 */
const TEAM_POISON_RECOVERY_SETTINGS_SCHEMA = z.object({
  enabled: z.boolean().default(false).volatile().description('Recover a provider-poisoned seat automatically at the threshold crossing: swap the configured model (when both route fields are set) and start the Member from a new context. Default: false — diagnosis and Team-room card only.'),
  provider: z.string().volatile().description('Provider of the model swap run before a poisoned seat\'s fresh context. Absent keeps the Member\'s current model.'),
  model: z.string().volatile().description('Model id of the model swap run before a poisoned seat\'s fresh context. Absent keeps the Member\'s current model.'),
})

/**
 * The scheduled Orchestrator digest (issue #134): a Host-side timer wakes every
 * enabled Orchestrator member when idle and prompts one report-only digest
 * into the digest Channel. Default OFF. The timer is a plain re-arming
 * `setTimeout`, not the dsh `schedule` service: a schedule reminder binds to a
 * sessionId, and a Member's session changes on rollover/renewal — the Host
 * resolves the live handle at every tick instead.
 */
const TEAM_DIGEST_SETTINGS_SCHEMA = z.object({
  enabled: z.boolean().default(false).volatile().description('Wake enabled Orchestrator members on schedule to post a team digest. Default: false.'),
  intervalMinutes: z.number().min(1).max(DIGEST_INTERVAL_MINUTES_MAX).default(1440).volatile().description(`Minutes between digest ticks; also the report window the digest prompt asks for. 1 to ${DIGEST_INTERVAL_MINUTES_MAX}. Default: 1440 (daily). Ignored while dailyAt is set.`),
  dailyAt: z.string().volatile().description("Optional daily fire time 'HH:MM' (Host-local). When set it replaces the interval as the fire schedule; intervalMinutes stays the report window. Invalid values fall back to the interval."),
  channel: z.string().default(DIGEST_CHANNEL_DEFAULT).volatile().description("Name of the Channel digests are posted to, created when missing. Default: 'team-digest'."),
})

/**
 * The Host row's whole schema: the profile fields verbatim, so their volatility
 * and defaults stay owned by {@link HUMAN_PROFILE_SETTINGS_SCHEMA}, plus the
 * gate and the judge. A patch layer that targets this row replaces its whole
 * config, so the parts are declared together here and nowhere else.
 */
export const TEAM_HOST_ROW_SETTINGS_SCHEMA = z.object({
  ...HUMAN_PROFILE_SETTINGS_SCHEMA.dict,
  gate: TEAM_PRESSURE_GATE_SCHEMA,
  jev: TEAM_JUDGE_SETTINGS_SCHEMA,
  poisonRecovery: TEAM_POISON_RECOVERY_SETTINGS_SCHEMA,
  digest: TEAM_DIGEST_SETTINGS_SCHEMA,
})

/** The default thread-summary model has no LLM service to call; the caller logs this once per Thread. */
class ThreadSummaryLlmUnavailable extends Error {}

/** Host owner of the single Agent Team in one dshHome. */
/** The `model/selection` payload shape: provider, model, and an optional string effort. */
/**
 * The Member's configured seat model, kept live by Team. dsh 0.2.2 removed the
 * framework's mutable `ModelSelectionRef`: the Agent now owns the durable
 * selection (`agent.model`), so this record only remembers what the seat wants
 * and `agent.model.select()` records it on the Session.
 */
interface SeatModelRef {
  current: ModelSelection
}

interface SeatModelSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

function seatModelSelection(selection: { readonly provider: string; readonly model: string; readonly reasoningEffort?: unknown }): SeatModelSelection {
  return {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: String(selection.reasoningEffort) }),
  }
}

function sameModelSelection(left: SeatModelSelection, right: SeatModelSelection): boolean {
  return left.provider === right.provider && left.model === right.model && left.reasoningEffort === right.reasoningEffort
}

/**
 * The session controller's `modelSelection` view, `next = pending ?? lastUsed`,
 * folded from one Session's own events with the same rules: a selection sets
 * `pending`; a request header sets `lastUsed` and clears `pending` only when the
 * request used it. Null when the Session has neither.
 */
export function projectedNextModelSelection(events: readonly SessionEvent[]): SeatModelSelection | null {
  let lastUsed: SeatModelSelection | null = null
  let pending: SeatModelSelection | null = null
  for (const event of events) {
    if (event.type === 'model/selection') {
      pending = seatModelSelection(event.data)
    } else if (event.type === 'request/header') {
      lastUsed = seatModelSelection(event.data.header.config)
      if (pending !== null && sameModelSelection(pending, lastUsed)) pending = null
    }
  }
  return pending ?? lastUsed
}

export default class AgentTeam extends TypertRemoteService {
  static Config = TEAM_HOST_ROW_SETTINGS_SCHEMA
  static inject = [
    'storageDomain',
    'workspaceRegistry',
    'agents',
    'agentDefaultModel',
    'agentPresets',
    'tools',
    'sessionPersistence',
    'sessionProjections',
  ]

  private domain?: Domain<typeof agentTeamDomainSpec>
  private ledger?: AgentTeamLedger
  /** Team memory (MOCT schema v8); present only beside the MOCT ledger backend. */
  private teamMemory?: TeamMemoryClient
  private readonly handles = new Map<AgentTeamMemberId, AgentHandle>()
  /** Live Member per session id; drives the root session/event listener. */
  private readonly memberBySessionId = new Map<SessionId, AgentTeamMemberId>()
  /** Live selection refs let model edits take effect without disposing the Session. */
  private readonly modelSelections = new Map<AgentTeamMemberId, SeatModelRef>()
  /** Extra instance slots 1..N-1 per seat (multi-instance contract v2); slot 0 is `handles`. */
  private readonly slotHandles = new Map<AgentTeamMemberId, Map<number, AgentHandle>>()
  /** Seat and slot per live extra-instance Session. */
  private readonly slotBySessionId = new Map<SessionId, { readonly memberId: AgentTeamMemberId; readonly slot: number }>()
  /** In-flight slot spawns, so one slot never starts twice. */
  private readonly slotSpawns = new Map<string, Promise<AgentHandle | undefined>>()
  /** Live selection refs of extra slots; a seat model edit reaches them like slot 0's. */
  private readonly slotSelections = new Map<string, SeatModelRef>()
  /** Routes taken in this process, ahead of their durable `thread-instance-bound` commit. */
  private readonly routedSlots = new Map<string, number>()
  /** Last delivered Inbox signature per extra slot (slot 0 keeps `notifiedInbox`). */
  private readonly notifiedSlotInbox = new Map<string, string>()
  /** Threads already delivered to each live extra-slot Session, seeded or not (A7b): only a Session's first delivery of a Thread seeds; a respawned slot is a new Session. */
  private readonly seededSlotThreads = new Map<SessionId, Set<AgentTeamThreadRef>>()
  /** Idle-end timers of extra slots; an ended slot keeps its bindings and respawns on demand. */
  private readonly slotIdleTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Agent ids with a turn in flight; restarts must wait for the boundary. */
  private readonly runningAgents = new Set<SessionId>()
  /** Per-Member runtime state: tool restrictions, skill mounts, warnings, private memory. */
  private readonly memberRuntime = new MemberRuntime({
    // Deferred field access: the constructor runs before `handles` is
    // populated, so the resolver must dereference at call time.
    ctx: this.ctx,
    liveMemberContext: memberId => {
      const handle = this.handles.get(memberId)
      if (handle === undefined) throw new Error(`Agent Member '${this.memberLabel(memberId)}' has no live session for a tool-policy update`)
      return handle.agent.ctx
    },
    runningAgents: this.runningAgents,
  })
  /**
   * The single seam for every per-Session stored read: handle lifecycle and
   * failure normalization live here, so a DSH persistence-interface change is
   * adapted once, and consumers choose policy by failure category instead of
   * matching error text.
   */
  private readonly sessionReader = new StoredSessionReader(this.ctx)
  /**
   * Why one Member shows error presence, per failure source. Reads prefer
   * activation, then runtime, then compaction; slots clear independently, so
   * a recovered runtime error re-reveals an outstanding compaction failure.
   * Keyed by Member rather than Session so a restarted Session cannot leak
   * stale keys.
   */
  private readonly memberFailures = new Map<AgentTeamMemberId, {
    /** Activation failed; the Member has no live Session to recover into. */
    activation?: AgentTeamMemberDiagnostic
    /** The Member Session reported agent/error. */
    runtime?: string
    /** Last non-busy automatic-compaction failure; entered transactions retain additional Session history. */
    compaction?: string
    /** The post-commit configuration apply failed; the stored row is ahead of the live surface. */
    capabilityApply?: AgentTeamMemberDiagnostic
    /**
     * Task-11: the Session's provider rejects its Turns with an identical 4xx
     * INVALID_REQUEST signature before any usage (poisoned). Sticky until a
     * clean recorded Turn or a non-matching failure clears it — the plain
     * `runtime` slot is cleared on every `running` status, which would hide
     * the very condition that needs a model switch or new context. Shown only
     * while `sessionId` is still the Member's current Session.
     */
    providerPoison?: { readonly detail: string; readonly failedTurns: number; readonly sessionId: SessionId }
  }>()
  private readonly pressurePolicy: TeamPressurePolicy
  /**
   * The gate thresholds the pressure policy reads, and the only copy of them:
   * refreshed in place from the row's volatile config, never replaced, so the
   * engine's per-step read sees a settings edit without a remount. It starts at
   * Team's own judge budget and the constructor's refresh replaces that with the
   * row's, so the budget is never absent at any point a step could read it.
   */
  private readonly gate: LivePressureGate = { judgeTimeoutMs: TEAM_JUDGE_TIMEOUT_DEFAULT_MS }
  /** The long-gap gate's judge: this Host's own `jev` mount, reconciled with the row. */
  private readonly contextJudge: TeamContextJudge
  private readonly notifiedInbox = new Map<AgentTeamMemberId, string>()
  /**
   * Per-Member notice delivery attempts, counted apart from the business
   * request ids that reveal unread facts: a retry after a failed wake is the
   * next attempt over the same durable facts, never a second operation.
   */
  private readonly notificationAttempts = new Map<AgentTeamMemberId, number>()
  private attachmentGcTimer?: ReturnType<typeof setInterval> | undefined
  /** The re-arming digest scheduler handle; absent while the digest is disabled between ticks. */
  private digestTimer?: ReturnType<typeof setTimeout> | undefined
  /**
   * New-release check behind the settings footnote. Memory-only and
   * background-refreshed, so the profile read path never waits on the
   * network and every failure settles as "no update known".
   */
  private readonly humanUpdateCheck = createHumanUpdateChecker({ currentVersion: HUMAN_PROFILE_VERSION })

  private readonly recovery = new RecoveryCoordinator({
    wake: memberId => { this.injectRecovery(memberId) },
    report: fact => { this.reportRecovery(fact) },
  })
  /**
   * Team's domain half of the continuity projection: the durable ref naming,
   * the Team-notice rule, and the boundary judgement (committed messages,
   * claim changes, first Thread arrivals). Its claim attribution resolves the
   * Task's Thread through the ledger, which is why the resolver reads
   * `this.ledger` lazily — the fold may run before the domain is open, and an
   * unattributed boundary is still a valid anchor.
   */
  private readonly contextProjectionHost = new TeamContextProjectionHost({
    threadForTask: taskRef => this.ledger?.threadForTask(taskRef),
  })
  /**
   * Context self-management: the one deep module that turns a Member's
   * successful `context_rollover` tool result into its next private context
   * generation. The ledger owns the binding audit, the engine's projection
   * unit owns intent, and this coordinator owns only reconstructible process
   * state. See docs/architecture/README.md and docs/team-collaboration/README.md.
   */
  /** Records each completed Turn with its Threads (contract §3.2). Reads the ledger lazily, so it can exist before the ledger does. */
  private readonly turnRecorder = new AgentTeamTurnRecorder(() => this.requireLedger(), (message, error) => {
    this.ctx.logger.warn(`${message}: ${error instanceof Error ? error.message : String(error)}`)
  }, (workspaceId, threadRefs) => this.scheduleThreadSummaries(workspaceId, threadRefs), receipt => this.emitRecorded(receipt), message => {
    this.ctx.logger.warn(message)
  }, (memberId, verdict, crossed) => this.onMemberPoisoned(memberId, verdict, crossed), memberId => this.onMemberPoisonCleared(memberId))

  /**
   * One Turn recorder per extra instance slot (multi-instance contract v2): a slot's Turns are recorded
   * and its errored Turns noted on their Threads under the seat's member id, while its open Turn, held
   * deliveries and provider-rejection streak stay its own. A slot never poisons the seat (§2), so its
   * recorder reports no poison. Kept across an idle end, so a respawned slot keeps its counts.
   */
  private readonly slotRecorders = new Map<string, AgentTeamTurnRecorder>()
  /** Warm starts per seat in the current warm-limit window, oldest first (contract §4.2). */
  private readonly warmStartsByMember = new Map<AgentTeamMemberId, number[]>()
  private readonly warmDeferTimers = new Map<AgentTeamMemberId, ReturnType<typeof setTimeout>>()
  /** The warm limit in force; the contract default until a per-seat setting is wired. */
  // Unlimited until configured: a wake to an idle seat starts at once, as it always has. `DEFAULT_WARM_LIMIT`
  // (1 per 60 s, contract §4.2) is applied by `configureWarmLimit`.
  private warmLimit: WarmLimit = UNLIMITED_WARM_LIMIT
  /**
   * Where a new Task Thread goes on a multi-instance seat (#92 step 4). `home` (default) routes it like any
   * Thread; `own` (`AGENT_TEAM_TASK_SESSIONS=own`) prefers an extra slot so Task work gets its own Session.
   * Opt-in because extra slots carry no recovery, rollover or pressure management: slot 0 alone does.
   */
  private taskSessions: 'home' | 'own' = process.env.AGENT_TEAM_TASK_SESSIONS?.trim() === 'own' ? 'own' : 'home'
  /** Extra slots whose last Turn failed; cleared when the slot runs again or ends. Only that slot reads `error`. */
  private readonly slotErrors = new Set<string>()

  /** Host activity feed (A13 v2): in-memory only, folded from session events. */
  private readonly activityFeed = new AgentTeamActivityFeed({
    identify: (memberId, slot) => this.activityIdentity(memberId, slot),
    invalidate: memberId => this.invalidateActivity(memberId),
  })
  /** Each seat's Thread for its running Turn, from the Turn's delivery notices. */
  private readonly activityThreads = new Map<AgentTeamMemberId, AgentTeamThreadRef>()
  /** Each extra slot's Thread for its running Turn, from the slot's own delivery notice. */
  private readonly slotActivityThreads = new Map<string, AgentTeamThreadRef>()
  /** Activity wake epoch: a process-local counter that never takes part in a projection comparison. */
  private activityEpoch = 0

  /** Thread summary policy and model call (contract §3.3). Plugin settings are not wired yet; `configureThreadSummary` is the seam. */
  private threadSummaryPolicy: ThreadSummaryPolicy = DEFAULT_THREAD_SUMMARY_POLICY
  private threadSummaryModel: (call: ThreadSummaryModelCall) => Promise<ThreadSummaryModelResult> = call => {
    // get(), not a bare read: 'llm' is not in static inject, and a bare read of it throws on the live Host.
    const llm = this.ctx.get('llm')
    if (llm === undefined) throw new ThreadSummaryLlmUnavailable('no LLM runtime is available for the thread summary')
    return callThreadSummaryModel(llm, call)
  }
  /** Threads whose summary was skipped for want of an LLM service, so the skip logs once per Thread. */
  private readonly summaryLlmUnavailableThreads = new Set<string>()
  /** Threads with a summary call in flight, keyed by workspace and Thread, so one Thread never runs two calls at once. */
  private readonly summarizingThreads = new Set<string>()

  /** Replace the summary policy and/or the model call. Tests use it; plugin settings will call it once their schema lands. */
  configureThreadSummary(options: { readonly policy?: Partial<ThreadSummaryPolicy>; readonly model?: (call: ThreadSummaryModelCall) => Promise<ThreadSummaryModelResult> }): void {
    if (options.policy !== undefined) this.threadSummaryPolicy = { ...this.threadSummaryPolicy, ...options.policy }
    if (options.model !== undefined) this.threadSummaryModel = options.model
  }

  /** Runs after a Turn is recorded, off the send path. Never throws into the recorder. */
  private scheduleThreadSummaries(workspaceId: WorkspaceId, threadRefs: readonly AgentTeamThreadRef[]): void {
    for (const threadRef of threadRefs) {
      const key = `${workspaceId}|${threadRef}`
      if (this.summarizingThreads.has(key)) continue
      let due: boolean
      try {
        due = this.threadSummaryDue(threadRef)
      } catch (error) {
        this.ctx.logger.warn(`agent-team: thread summary check for '${threadRef}' failed: ${error instanceof Error ? error.message : String(error)}`)
        continue
      }
      if (!due) continue
      this.summarizingThreads.add(key)
      void this.runThreadSummary(workspaceId, threadRef, 'rolling')
        .catch(error => this.ctx.logger.warn(`agent-team: thread summary for '${threadRef}' failed, no retry: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => this.summarizingThreads.delete(key))
    }
  }

  /** Due when enough Turns name the Thread, or enough Message tokens accrued, since its last summary. */
  private threadSummaryDue(threadRef: AgentTeamThreadRef): boolean {
    if (!this.threadSummaryPolicy.enabled) return false
    const ledger = this.requireLedger()
    const since = ledger.latestThreadSummary(threadRef)?.coversThroughSequence ?? 0
    const tokens = ledger.threadMessagesAfter(threadRef, since).reduce((sum, message) => sum + estimateTokens(message.body), 0)
    return summaryDue({ turns: ledger.recordedTurnsNamingThreadAfter(threadRef, since), tokens }, this.threadSummaryPolicy)
  }

  /**
   * Summarize one Thread from the committed Messages after its last summary. Over the input cap the
   * call is skipped and logged, never truncated; a model failure logs and commits nothing. Returns the
   * committed summary, or undefined when none was committed.
   */
  async runThreadSummary(workspaceId: WorkspaceId, threadRef: AgentTeamThreadRef, trigger: 'rolling' | 'wrapup'): Promise<AgentTeamThreadSummaryCommittedData | undefined> {
    const ledger = this.requireLedger()
    const latest = ledger.latestThreadSummary(threadRef)
    const messages = ledger.threadMessagesAfter(threadRef, latest?.coversThroughSequence ?? 0)
    if (messages.length === 0) return undefined
    const lines = messages.map(message => ({ messageRef: message.messageRef, sender: ledger.getMember(message.sender)?.handle ?? message.sender, body: message.body }))
    // Prior summary plus as many oldest Messages as fit; coverage stops at the last one included.
    const window = selectSummaryWindow(latest?.text, lines)
    if (!window.ok) {
      // The blocking Message is the oldest uncovered one: the window always starts there.
      this.ctx.logger.warn(`agent-team: thread summary for '${threadRef}' skipped at Message '${messages[0]!.messageRef}': it alone exceeds the ${SUMMARY_INPUT_TOKEN_CAP} estimated input token cap (${window.tokens}); this Thread's summaries stall until resolved`)
      return undefined
    }
    const last = messages[window.included - 1]!
    let output: ThreadSummaryModelResult
    try {
      output = await this.threadSummaryModel({ model: this.threadSummaryPolicy.model, input: window.input, maxTokens: SUMMARY_OUTPUT_TOKEN_CAP })
    } catch (error) {
      if (error instanceof ThreadSummaryLlmUnavailable) {
        // No LLM service is mounted: log once per Thread, commit nothing, and do not retry.
        if (!this.summaryLlmUnavailableThreads.has(threadRef)) {
          this.summaryLlmUnavailableThreads.add(threadRef)
          this.ctx.logger.warn(`agent-team: thread summary for '${threadRef}' skipped: no LLM service is mounted; nothing committed, no retry`)
        }
        return undefined
      }
      this.ctx.logger.warn(`agent-team: thread summary model call for '${threadRef}' failed, no retry: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
    if (output.text.length === 0) {
      this.ctx.logger.warn(`agent-team: thread summary model returned no text for '${threadRef}', nothing committed`)
      return undefined
    }
    const result = await ledger.commitThreadSummary({
      requestId: `thread-summary:${threadRef}:${last.sequence}` as AgentTeamRequestId,
      workspaceId, actor: agentTeamHumanActor(), threadRef, trigger, text: output.text,
      coversThroughSequence: last.sequence, transcriptTokens: window.input.tokens, model: output.model, usage: output.usage,
    })
    return result.value.summary
  }

  /** The current summary of one Thread, or null before its first summary commits (contract §3.3). */
  @Remote('threadSummary')
  threadSummary(request: { workspaceId: AgentTeamViewRequest['workspaceId']; threadRef: AgentTeamThreadRef }): { generation: number; text: string; trigger: 'rolling' | 'wrapup'; at: string } | null {
    this.requireWorkspace(request.workspaceId)
    const latest = this.requireLedger().latestThreadSummary(request.threadRef)
    if (latest === undefined) return null
    return { generation: latest.generation, text: latest.text, trigger: latest.trigger, at: latest.at }
  }

  /** Turns this host did not record since start; `sessionStats` reports them so SessionRun under-counts are visible. */
  unrecordedTurns(): { readonly failed: number; readonly unprovable: number } {
    let { failed, unprovable } = this.turnRecorder.unrecordedTurns
    for (const recorder of this.slotRecorders.values()) {
      failed += recorder.unrecordedTurns.failed
      unprovable += recorder.unrecordedTurns.unprovable
    }
    return { failed, unprovable }
  }

  /** The Turn recorder of one extra slot, created on first use. */
  private slotRecorder(memberId: AgentTeamMemberId, slot: number): AgentTeamTurnRecorder {
    const key = slotKey(memberId, slot)
    const existing = this.slotRecorders.get(key)
    if (existing !== undefined) return existing
    const created = new AgentTeamTurnRecorder(() => this.requireLedger(), (message, error) => {
      this.ctx.logger.warn(`${message} (instance slot ${slot}): ${error instanceof Error ? error.message : String(error)}`)
    }, (workspaceId, threadRefs) => this.scheduleThreadSummaries(workspaceId, threadRefs), receipt => this.emitRecorded(receipt), message => {
      this.ctx.logger.warn(`${message} (instance slot ${slot})`)
    })
    this.slotRecorders.set(key, created)
    return created
  }

  /** The retained reader of the continuity projection registration; set once `onLoad` registers it. */
  private contextProjection: { stateOf(session: Agent['session']): ContextProjectionState | undefined; dispose(): unknown } | undefined
  private readonly contextManagement = createTeamContextManagement({
    agentForMember: memberId => this.handles.get(memberId)?.agent,
    memberForAgent: agent => this.memberForAgent(agent),
    projectionForMember: (memberId, sessionId) => {
      const handle = this.handles.get(memberId)
      if (handle === undefined || handle.agent.session.id !== sessionId) return undefined
      // The engine's registered unit folds this Session's durable log (replay
      // on attach, then incrementally per committed event) and keys every ref
      // to the Session that recorded it; the registry materializes the cell
      // lazily, so a Member that has not folded yet is built on this read.
      return this.contextProjection?.stateOf(handle.agent.session)
    },
    executeTransition: (memberId, plan) => this.executeMemberTransition(memberId, plan),
    log: message => { this.ctx.logger.warn(`agent-team: ${message}`) },
  })
  /**
   * Per-Member lifecycle chains: one Member's long waits (its turn boundary,
   * its idle) hold only that Member's later operations, so managing another
   * Member never queues behind them. Order within a chain is submission
   * order, preserving same-Member edit/stop/archive/remove/transition
   * sequencing; cross-Member commits stay totally ordered by the ledger's own
   * single writer queue.
   */
  private readonly memberLifecycleTails = new Map<AgentTeamMemberId, Promise<void>>()
  /**
   * addMember chains by request id: the Member id does not exist until the
   * commit answers, and concurrent duplicates of one request must serialize
   * so exactly one of them activates the replayed id.
   */
  private readonly additionLifecycleTails = new Map<AgentTeamRequestId, Promise<void>>()
  /** Resolves when Host teardown starts: in-chain idle waits release on it instead of outliving the Host. */
  private readonly shutdown = (() => {
    let resolve!: () => void
    const promise = new Promise<void>(finish => { resolve = finish })
    return Object.freeze({ promise, resolve })
  })()
  private accepting = true
  /** One adoption attempt per boot: the two readiness edges fire once each, and this keeps their attempt single. */
  private legacyAdoptionStarted = false
  /**
   * Presence wake epoch: Agent running/idle/failure is runtime state with no
   * durable fact behind it, so the presence scope counts those edge wakes in
   * process. It never takes part in a projection waiter's comparison.
   */
  private presenceEpoch = 0
  private readonly changeWaiters = new Set<ChangeWaiter>()

  constructor(ctx: Context, public config: Config) {
    super(ctx, 'agentTeam')
    this.refreshGate()
    this.contextJudge = new TeamContextJudge(this.ctx, {
      config: () => this.judgeConfig(),
      deadlineMs: () => this.gate.judgeTimeoutMs ?? TEAM_JUDGE_TIMEOUT_DEFAULT_MS,
    })
    this.pressurePolicy = new TeamPressurePolicy({
      agentForMember: memberId => this.handles.get(memberId)?.agent,
      limitsForAgent: agent => this.routeLimitsForAgent(agent),
      compactionForAgent: agent => {
        const engine = this.compactionForAgent(agent)
        return engine === undefined ? undefined : { reduce: (reason, signal) => engine.compactIfNeeded(agent, reason, signal) }
      },
      activeClaimLabels: memberId => this.activeClaimLabels(memberId),
      runningJobLabels: memberId => this.runningJobLabels(memberId),
      // Deployment policy: the row's own gate config, whose omitted fields the
      // engine answers with its own defaults. This object is this Host's one
      // copy, refreshed in place on every settings write, so an edit reaches the
      // next step judged instead of the next mount.
      gate: this.gate,
      /**
       * The relatedness judge of the long-gap gate: the service this Host
       * mounts from its own row's key, or one a deployment mounted itself. No
       * key and no other mount leaves the gate off — a missing judge is a
       * deployment choice, never a failure — and the read is lazy, so a key
       * written after this Host mounted still answers on the next step.
       */
      judgeForAgent: () => this.contextJudge.judge(),
      failed: (memberId, diagnostic) => {
        this.setMemberFailure(memberId, 'compaction', diagnostic)
        this.emitAutoCompactionChanged(memberId)
      },
      log: (message, memberId) => { this.ctx.logger.warn(`agent-team: ${message} (member ${this.memberLabel(memberId)})`) },
    })
    // Human profile: this Host row's own Config (name + avatarRef, both
    // volatile), so the settings service derives its form from the schema and
    // an edit lands in the running plugin without a remount. Team's own page
    // owns that surface, so the row declares itself presentation-owned rather
    // than schema-page owned. Reads go straight to the live Config reference;
    // this subscription is the change signal the retired section hook used to
    // be — the ledger's runtime @ handle follows every edit.
    this.ctx.inject(['settings'], settingsCtx => {
      settingsCtx.effect(() => settingsCtx.settings.configure({ auto: false }, this.ctx.fiber))
      this.adoptLegacyHumanProfile()
    })
    this.ctx.on('loader/volatile-update', () => {
      this.syncHumanHandle()
      // The whole row is volatile, so every write the settings surface makes is
      // one reconciliation. The gate comes first: the judge's own budget is
      // derived from the gate's deadline, so a write that raises both must not
      // be reconciled against the deadline it replaced.
      this.refreshGate()
      // The digest re-arms from the live values, so enabling, disabling or
      // retiming it lands without a restart; armDigestTimer is clear-first, so
      // a re-arm during a running tick cannot double-schedule.
      this.armDigestTimer()
      void this.contextJudge.sync().catch(error => {
        this.ctx.logger.warn('agent-team: the relatedness judge could not be reconciled: %s', error instanceof Error ? error.message : String(error))
      })
    })
  }

  /** The Host row's judge settings, as one plain config for the mount. */
  private judgeConfig(): TeamContextJudgeConfig {
    return {
      apiKey: this.config.jev.apiKey.get(),
      apiKeyEnv: this.config.jev.apiKeyEnv.get(),
      model: this.config.jev.model.get(),
      apiBase: this.config.jev.apiBase.get(),
    }
  }

  /**
   * Copy the row's gate thresholds into the one gate object the pressure policy
   * holds. Called once at construction and again on every volatile update, so
   * the policy always reads the thresholds the settings document states.
   *
   * Two fields pass through as the row states them, and the engine answers an
   * omitted one with its own default. The judge's budget does not: a judge is
   * reached over a network, so Team answers for that number itself rather than
   * making every deployment discover the engine's local-call default.
   */
  private refreshGate(): void {
    this.gate.tokens = this.config.gate.tokens.get()
    this.gate.idleMs = this.config.gate.idleMs.get()
    this.gate.judgeTimeoutMs = this.config.gate.judgeTimeoutMs.get() ?? TEAM_JUDGE_TIMEOUT_DEFAULT_MS
  }

  /** Current human display name; the single source for team_view and @ matching. */
  humanHandle(): string {
    const name = normalizeHumanName(this.config.name.get())
    return name === '' ? HUMAN_PROFILE_DEFAULT_NAME : name
  }

  /** Current human profile reference held in this Host row's Config (name + avatarRef). */
  humanProfile(): { readonly name: string; readonly avatarRef?: string | undefined } {
    const avatarRef = this.config.avatarRef.get()
    return Object.freeze({ name: this.humanHandle(), ...(avatarRef === undefined ? {} : { avatarRef }) })
  }

  /** Push the current Config name into the ledger's runtime @ handle. */
  private syncHumanHandle(): void {
    try {
      this.ledger?.setHumanDisplayHandle(this.humanHandle())
    } catch {
      // The ledger is absent before Service.init; the post-open sync covers it.
    }
  }

  /**
   * The two judgements the Config schema cannot make about a Human name: the
   * same non-empty floor as Member handles, plus global uniqueness against live
   * Members. `setHumanProfile` runs it before the write, so a colliding rename
   * rejects instead of persisting. It reads the one field it judges, so the
   * caller passes the name alone rather than a whole profile shape.
   */
  private validateHumanProfile(value: { readonly name: string }): void {
    const name = assertValidHumanName(value.name)
    const ledger = this.ledger
    if (ledger === undefined) return
    const normalized = name.normalize('NFKC').trim().toLowerCase()
    for (const member of ledger.listMembers()) {
      if (member.state === 'inactive' || member.state === 'archived') continue
      if (member.handle.normalize('NFKC').trim().toLowerCase() === normalized) {
        throw new Error(`human name '${name}' collides with an existing Member handle`)
      }
    }
  }

  /**
   * One-time adoption of the profile facts the retired `agent-team-human`
   * settings section held (see `LEGACY_HUMAN_PROFILE_SECTION` for why the
   * upstream importer cannot carry them over). The values land in this Host
   * row's own Config through the same Remote the profile page writes, so the
   * page, the ledger's @ handle, and every avatar seat follow as after any
   * edit. Readiness has two one-way edges — the settings service arrives, the
   * ledger opens — and whichever fires second starts the attempt; only a
   * pristine profile is adopted, and one attempt per boot is its whole
   * lifetime, so adoption never loops and never re-writes.
   */
  private adoptLegacyHumanProfile(): void {
    if (this.legacyAdoptionStarted) return
    if (this.ctx.get('settings') === undefined || this.ledger === undefined) return
    this.legacyAdoptionStarted = true
    void this.adoptLegacyHumanProfileNow().catch((error: unknown) => {
      this.ctx.logger.warn('agent-team: legacy human profile adoption failed: %s', String(error))
    })
  }

  /** Carry the first legacy document that still has the section into a pristine profile. */
  private async adoptLegacyHumanProfileNow(): Promise<void> {
    // A profile-launched Host always carries the profile context; a Host booted
    // without one still adopts from the DSH home, which is where a pre-rc.1
    // install kept the document. Read through `get`: cordis refuses a direct
    // `ctx.profileContext` for a service this plugin does not declare, and
    // adoption may not gate the Host on app-boot.
    const profileHome: string | undefined = this.ctx.get('profileContext')?.home
    const homes = profileHome === undefined ? [dshHomePath()] : [dshHomePath(), profileHome]
    const candidates = new Set(homes.flatMap(home => [join(home, 'settings.yaml'), join(home, 'settings.yaml.imported')]))
    let legacy: LegacyHumanProfileFields | undefined
    let source: string | undefined
    for (const candidate of candidates) {
      let text: string
      try {
        text = readFileSync(candidate, 'utf8')
      } catch {
        // Absent candidates are the steady state once adoption settles; the
        // live document is one only because the first boot after the upgrade
        // can race the importer that renames it.
        continue
      }
      const parsed = parseLegacyHumanProfile(text)
      if (parsed !== undefined) {
        legacy = parsed
        source = candidate
        break
      }
    }
    if (legacy === undefined || source === undefined) return
    // The reference is carried only while its bytes still draw: the avatar
    // store is the authority for whether this avatar exists at all.
    let avatarRef = legacy.avatarRef
    if (avatarRef !== undefined && await readHumanAvatar(humanAvatarsRoot(), avatarRef) === undefined) avatarRef = undefined
    const plan = planLegacyAdoption(this.humanProfile(), {
      ...(legacy.name === undefined ? {} : { name: legacy.name }),
      ...(avatarRef === undefined ? {} : { avatarRef }),
    })
    if (plan === undefined) return
    await this.setHumanProfile(plan)
    this.ctx.logger.info('agent-team: adopted the legacy human profile from %s', source)
  }

  /** Open the durable ledger and restore every enabled Member independently. */
  protected async [Service.init](): Promise<void> {
    // The judge is mounted from the row's own key before the first step can be
    // judged: a deployment that states one gets the gate from its first turn,
    // and one that states none keeps the gate off without a failure.
    await this.contextJudge.sync()
    // The continuity projection registers once per Host: the framework keeps
    // one unit per projection key and drives it for every Session, so Team's
    // fold is session-agnostic and the state carries the identity it folds.
    // The registration rides this plugin's fiber — unloading Team removes the
    // key (and its cached cells) from later drives and snapshots.
    // Registration resolves to a retained reader (dsh 0.2.2): keep it for the
    // per-Session state reads and release it with the fiber.
    this.ctx.effect(async () => {
      // Root access drifted between harness generations: the certified line
      // exposes it as the `root` instance property, the merged line as the
      // `Context.root` symbol key. Probe for the neck both generations share —
      // `sessionProjections.register` — with `in` narrowing, so both compile.
      const scopes: unknown = this.ctx
      const instanceRoot = scopes !== null && typeof scopes === 'object' && 'root' in scopes
        ? (scopes as { root: unknown }).root
        : undefined
      const staticKey: unknown = (Context as unknown as Record<string, unknown>)['root']
      const staticRoot = scopes !== null && typeof scopes === 'object' && typeof staticKey === 'symbol' && staticKey in scopes
        ? (scopes as Record<symbol, unknown>)[staticKey]
        : undefined
      const root = instanceRoot ?? staticRoot
      if (root === null || typeof root !== 'object' || !('sessionProjections' in root)) {
        throw new Error('agentTeam.contextProjection: no root context available')
      }
      const registry = (root as { sessionProjections: unknown }).sessionProjections
      if (registry === null || typeof registry !== 'object' || !('register' in registry)) {
        throw new Error('agentTeam.contextProjection: root has no sessionProjections registry')
      }
      const register = (registry as { register: unknown }).register
      if (typeof register !== 'function') {
        throw new Error('agentTeam.contextProjection: sessionProjections.register is not callable')
      }
      const registration = await (register as (def: unknown) => Promise<{ stateOf(session: Agent['session']): ContextProjectionState | undefined; dispose(): unknown }>).call(
        registry,
        createTeamContextProjectionDefinition(this.contextProjectionHost),
      )
      this.contextProjection = registration as unknown as typeof this.contextProjection
      return () => {
        if (this.contextProjection === registration as unknown as typeof this.contextProjection) this.contextProjection = undefined
        void (registration as unknown as { dispose(): unknown }).dispose()
      }
    }, 'agentTeam.contextProjection')
    this.ctx.on('agent/error', ({ agent, error }) => {
      const member = this.memberForAgent(agent)
      if (member === undefined) {
        this.onSlotError(agent)
        return
      }
      const message = error instanceof Error ? error.message : String(error)
      this.setMemberFailure(member.memberId, 'runtime', message)
      this.activityThreads.delete(member.memberId)
      this.activityFeed.onAgentError(member.memberId)
      // Every occurrence is classified here, including the two verdicts the
      // coordinator then reports no state change for (a terminal error with no
      // episode to cancel, and a repeat after standing down). Those belong at
      // diagnostic level: they explain why no automatic recovery was scheduled,
      // while the coordinator's own lines stay bounded by state changes.
      const kind = classifyRecoverableError(error)
      this.ctx.logger.debug(`agent-team: ${this.memberScope(member.memberId, agent.id)} reported an error classified as ${kind === undefined ? 'not automatically recoverable' : `recoverable ${kind}`}: ${message}`)
      this.recovery.onError(member.memberId, error)
      this.emitMemberPresenceChanged(member)
    })
    this.ctx.on('agent/status', ({ agent, status }) => {
      const member = this.memberForAgent(agent)
      if (status === 'running') this.runningAgents.add(agent.id)
      else this.runningAgents.delete(agent.id)
      if (member === undefined) this.onSlotStatus(agent, status)
      if (status === 'running' && member !== undefined) {
        const recovered = this.clearMemberFailure(member.memberId, 'runtime')
        if (recovered) this.notifiedInbox.delete(member.memberId)
        this.emitMemberPresenceChanged(member)
        // A rollover/recovery in flight delivers its own sequenced
        // rederived Inbox after the handoff and carried input; a status-driven
        // steer here would claim the handoff turn's next step and leapfrog
        // the carried messages.
        if (!this.contextManagement.isTransitioning(member.memberId)) this.notifyMember(agent, { kind: 'running' })
      }
      // A turn that ends without an error closes any automatic recovery episode.
      // The idle transition is itself presence-affecting (working → available),
      // so it must wake presence watchers exactly like the running transition
      // above; without this wake, cached Client member rows keep showing the
      // Member as working after every turn until an unrelated change arrives.
      if (status === 'idle' && member !== undefined) {
        this.activityThreads.delete(member.memberId)
        this.activityFeed.onAgentIdle(member.memberId)
        if (this.memberFailures.get(member.memberId)?.runtime === undefined) {
          this.recovery.onCleanTurnEnd(member.memberId)
        }
        this.emitMemberPresenceChanged(member)
      }
    })
    // The store's dispatch carrier is untagged, so a scope-tagged listener
    // inside the Agent setup would receive nothing; one root listener that
    // maps the session id back to its Member is the seam that works (same
    // shape as the `agent/status` listener above). The first turn of a
    // freshly published Member cannot race this: `handles.set()` precedes the
    // same activation continuation that publishes the Agent, so by the time
    // any tool call streams, the map lookup succeeds.
    this.ctx.on('session/event', (session, event) => {
      const memberId = this.memberBySessionId.get(session.id)
      if (memberId === undefined) {
        this.onSlotSessionEvent(session.id, event)
        return
      }
      const handle = this.handles.get(memberId)
      if (handle === undefined || handle.agent.session.id !== session.id) return
      this.turnRecorder.onSessionEvent(memberId, session.id, event)
      this.activityFeed.onSessionEvent(memberId, event)
      // The seat's model is authoritative: a composer pick on the seat Session is re-asserted away.
      if (event.type === 'model/selection') queueMicrotask(() => { this.assertSeatModel(memberId, handle.agent, 'composer pick') })
      // A successful assistant response ends any open provider-overflow
      // recovery sequence for this Member.
      if (event.type === 'assistant/message') this.pressurePolicy.onAssistantMessage(memberId)
      // Context management reacts only after a successful durable tool/result;
      // the projection (not this listener) decides what that means.
      this.contextManagement.onSessionEvent(memberId, handle.agent, event)
    })
    const domain = await this.ctx.storageDomain.open(agentTeamDomainSpec)
    this.ctx.effect(() => async () => {
      this.accepting = false
      // Host shutdown must not depend on a turn that may never end: release
      // every wait (in-chain idle waits through the gate, boundary waits
      // through the runtime), so the chains below can drain to zero first.
      this.shutdown.resolve()
      this.memberRuntime.releaseTurnWaits()
      for (const timer of this.warmDeferTimers.values()) clearTimeout(timer)
      this.warmDeferTimers.clear()
      this.recovery.dispose()
      this.activityFeed.dispose()
      this.contextManagement.dispose()
      this.pressurePolicy.dispose()
      if (this.attachmentGcTimer !== undefined) clearInterval(this.attachmentGcTimer)
      this.attachmentGcTimer = undefined
      if (this.digestTimer !== undefined) clearTimeout(this.digestTimer)
      this.digestTimer = undefined
      this.emitChanged()
      // Every lifecycle operation enqueued before `accepting` flipped is in
      // one of the two maps (new ones reject at enqueue), so this snapshot
      // drains them all.
      await Promise.all([...this.memberLifecycleTails.values(), ...this.additionLifecycleTails.values()])
      await Promise.all([...this.handles.values()].map(handle => handle.dispose()))
      this.handles.clear()
      await Promise.all([...this.slotHandles.keys()].map(memberId => this.disposeSlots(memberId)))
      this.modelSelections.clear()
      this.memberRuntime.disposeAll()
      this.runningAgents.clear()
      await domain.close()
    }, 'agentTeam.dispose')
    this.domain = domain
    // MOCT Team Room (contract v0.3 §2): when MOCT_TEAM_URL is set, the ledger's
    // operations table is the backend's log, not the local domain table. The
    // domain still opens for the other tables. The workspace id is required so
    // a shared backend never mixes two hosts' sequence spaces.
    const mocUrl = process.env.MOCT_TEAM_URL?.trim()
    const operationsTable = mocUrl
      ? await MoctOperationsTable.open<AgentTeamOperationId, AgentTeamOperation>({
          baseUrl: mocUrl,
          workspaceId: requiredEnv('MOCT_TEAM_WORKSPACE'),
        })
      : domain.table('operations')
    if (mocUrl) this.teamMemory = new TeamMemoryClient({ baseUrl: mocUrl })
    const ledger = new AgentTeamLedger(operationsTable)
    this.ledger = ledger
    // A live Config edit in the constructor's window may have arrived before
    // the ledger existed; sync once here so @ matching starts from the stored
    // name.
    this.syncHumanHandle()
    this.adoptLegacyHumanProfile()
    const initialization = await ledger.initialize()
    if (initialization.committed) this.emitCommitted(initialization.value)
    this.startAttachmentGc(ledger)
    this.startDigestScheduler()
    // One metadata listing serves every Member restore; per-member list calls
    // would repeat the same I/O linearly during startup.
    const persistedSessions = new Set((await this.persistedSessionHeaders()).map(snapshot => snapshot.header.id))
    await this.sweepWorkspaceParticipations(ledger)
    for (const member of ledger.listMembers()) {
      if (member.state === 'enabled') {
        // A renewal or rollover that committed but never finished leaves no
        // live handle to reveal it: startup derives the outstanding effects
        // from the ledger and the registry's archive set. A Workspace fault
        // must not keep the Member from running on its recorded binding, so
        // the ordinary activation path still runs when the retire half cannot
        // be finished here.
        try {
          await this.finishMemberTransition(member.memberId, { knownSessions: persistedSessions })
        } catch (error) {
          this.ctx.logger.warn(`agent-team: could not finish the recorded Session transition for member '${member.handle}': ${error instanceof Error ? error.message : String(error)}`)
        }
        if (!this.handles.has(member.memberId)) await this.activateMember(member, undefined, persistedSessions)
      } else {
        // Every other durable state converges through the same effect table
        // its operation runs after the commit, so a crash or a failed call
        // between commit and effect is finished here. One Member's fault
        // must not fail the boot: it is logged and retried at the next
        // startup, where the call that failed may have healed.
        try {
          await this.convergeMemberEffects(member)
        } catch (error) {
          this.ctx.logger.warn(`agent-team: could not converge member '${member.handle}' to its '${member.state}' state: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
  }

  /**
   * Lazy Workspace-deletion handling: a Workspace that no longer exists can
   * only be detected through the registry — there is no deletion event. A
   * dead non-default participation is withdrawn here (its Claims and
   * Attention release through the normal leave path); a dead default
   * Workspace is left alone — activation fails on its missing cwd and the
   * Member surfaces as unavailable for Human attention.
   */
  private async sweepWorkspaceParticipations(ledger: AgentTeamLedger): Promise<void> {
    for (const member of ledger.listMembers()) {
      if (member.state === 'inactive' || member.state === 'archived') continue
      for (const workspaceId of ledger.workspacesOf(member.memberId)) {
        if (workspaceId === member.workspaceId || this.ctx.workspaceRegistry.get(workspaceId) !== undefined) continue
        this.ctx.logger.warn(`agent-team: workspace '${workspaceId}' is gone; withdrawing member '${member.handle}' from it`)
        try {
          await ledger.leaveWorkspace({ requestId: randomUUID() as AgentTeamRequestId, workspaceId, memberId: member.memberId, actor: agentTeamHumanActor() })
        } catch (error) {
          this.ctx.logger.warn(`agent-team: failed to withdraw member '${member.handle}' from deleted workspace '${workspaceId}': ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
  }

  /**
   * Whether one Member Session has durable persisted content, decided through
   * {@link SessionPersistence.stat} rather than a bare metadata listing: the
   * backend reports a still-draining session through its pending header, so a
   * resume racing a suspend's fire-and-forget final flush cannot mistake a
   * still-draining persisted Session for an unpersisted one and fork a fresh
   * generation over it.
   */
  private async sessionPersisted(sessionId: SessionId): Promise<boolean> {
    return this.sessionReader.exists(sessionId)
  }

  /** Resolve one exact live Agent to its durable Team Member; forks do not inherit identity. */
  memberForAgent(agent: Agent): AgentTeamAgentMember | undefined {
    for (const [memberId, handle] of this.handles) {
      if (handle.agent === agent) return this.requireLedger().getMember(memberId)
    }
    return undefined
  }

  /**
   * Resolve any live instance of a seat, slot 0 or an extra slot, to the seat and its slot.
   * Instances share the seat's identity (contract v2 §1.3): Team tools act as @seat from any slot.
   */
  seatForAgent(agent: Agent): { readonly member: AgentTeamAgentMember; readonly slot: number } | undefined {
    const member = this.memberForAgent(agent)
    if (member !== undefined) return { member, slot: 0 }
    const entry = this.slotBySessionId.get(agent.id)
    if (entry === undefined || this.slotHandles.get(entry.memberId)?.get(entry.slot)?.agent !== agent) return undefined
    const seat = this.requireLedger().getMember(entry.memberId)
    return seat === undefined ? undefined : { member: seat, slot: entry.slot }
  }

  /** The seat behind any live instance; the member-context row injects the seat's memory into every slot. */
  seatMemberForAgent(agent: Agent): AgentTeamAgentMember | undefined {
    return this.seatForAgent(agent)?.member
  }

  /** Return every durable Member with current process availability. */
  members(): readonly AgentTeamAgentMemberStatus[] {
    return this.requireLedger().listMembers().map(member => this.memberStatus(member))
  }

  /** Running Turns of this Workspace's seats (A13 v2), read from the in-memory feed; never persisted. */
  @Remote('memberActivity')
  memberActivity(request: AgentTeamMemberActivityRequest): AgentTeamMemberActivityResult {
    this.requireWorkspace(request.workspaceId)
    const ledger = this.requireLedger()
    const activities = this.activityFeed.snapshot(request.threadRef)
      .filter(activity => ledger.participatesIn(activity.memberId, request.workspaceId))
    return { revision: this.activityEpoch, activities }
  }

  /** Read-only navigation lookup for branded Task refs found in message bodies. */
  @Remote('resolveTaskRefs')
  resolveTaskRefs(request: AgentTeamResolveTaskRefsRequest): AgentTeamResolveTaskRefsResult {
    this.requireWorkspace(request.workspaceId)
    const seen = new Set<AgentTeamTaskRef>()
    const taskRefs = request.taskRefs.filter(taskRef => {
      if (seen.has(taskRef)) return false
      seen.add(taskRef)
      return true
    })
    return Object.freeze({ resolved: Object.freeze(this.requireLedger().resolveTaskRefs(request.workspaceId, taskRefs)) })
  }

  /** Read-only navigation lookup for branded Thread refs found in message bodies. */
  @Remote('resolveThreadRefs')
  resolveThreadRefs(request: AgentTeamResolveThreadRefsRequest): AgentTeamResolveThreadRefsResult {
    this.requireWorkspace(request.workspaceId)
    const seen = new Set<AgentTeamThreadRef>()
    const threadRefs = request.threadRefs.filter(threadRef => {
      if (seen.has(threadRef)) return false
      seen.add(threadRef)
      return true
    })
    return Object.freeze({ resolved: Object.freeze(this.requireLedger().resolveThreadRefs(request.workspaceId, threadRefs)) })
  }

  /** Read-only quote context for Messages cited by `replyToMessageRef`; unknown refs are omitted. */
  @Remote('resolveMessageRefs')
  resolveMessageRefs(request: AgentTeamResolveMessageRefsRequest): AgentTeamResolveMessageRefsResult {
    this.requireWorkspace(request.workspaceId)
    const messageRefs = [...new Set(request.messageRefs)]
    return Object.freeze({ resolved: Object.freeze(this.requireLedger().resolveMessageRefs(request.workspaceId, messageRefs)) })
  }

  /** Browser-safe Human roster, optionally filtered to one participation. */
  @Remote('members')
  membersForClient(request: AgentTeamMembersRequest): readonly AgentTeamClientMemberStatus[] {
    if (request.workspaceId !== undefined) this.requireWorkspace(request.workspaceId)
    const ledger = this.requireLedger()
    return this.members()
      .filter(status => request.workspaceId === undefined || ledger.participatesIn(status.member.memberId, request.workspaceId))
      .map(({ member: { privateMemoryPath: _privateMemoryPath, ...member }, ...status }) => Object.freeze({ ...status, member: Object.freeze(member), workspaceIds: ledger.workspacesOf(member.memberId) }))
  }

  /** Emit a current baseline, then coalesced invalidations until canceled. */
  @Remote({ mode: 'stream' })
  async * changes(request: AgentTeamChangesRequest, signal?: AbortSignal): AsyncIterable<AgentTeamChangesResult> {
    const scope = this.validateChangeScope(request.scope)
    let pending: number | undefined
    let resume: (() => void) | undefined
    const waiter: ChangeWaiter = {
      scope,
      wake: version => {
        pending = version
        resume?.()
      },
    }
    const onAbort = (): void => { resume?.() }
    if (signal?.aborted || !this.accepting) return
    this.changeWaiters.add(waiter)
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      // Listen before yielding so a commit during the consumer's read is kept.
      yield { version: this.changeVersionOf(scope) }
      while (!signal?.aborted && this.accepting) {
        if (pending === undefined) await new Promise<void>(resolve => { resume = resolve })
        resume = undefined
        if (signal?.aborted || !this.accepting) return
        if (pending !== undefined) {
          const version = pending
          pending = undefined
          yield { version }
        }
      }
    } finally {
      this.changeWaiters.delete(waiter)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  /** Return durable Team status without issuing a model request or a storage write. */
  status(): AgentTeamStatus {
    return this.requireLedger().status()
  }

  @Remote('createChannel')
  async createChannel(request: AgentTeamCreateChannelRequest): Promise<AgentTeamCreateChannelResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    const ledger = this.requireLedger()
    if (!ledger.hasCommitted(request.requestId)) this.assertChannelMembersAvailable(request.memberIds)
    const result = await ledger.createChannel({ ...request, actor: agentTeamHumanActor() })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Human rename of one Channel's display facts; identity refs are immutable. */
  @Remote('updateChannel')
  async updateChannel(request: AgentTeamUpdateChannelRequest): Promise<AgentTeamUpdateChannelResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    const result = await this.requireLedger().updateChannel({ ...request, actor: agentTeamHumanActor() })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /**
   * Archive one Channel: hidden from every surface with all facts kept. Pure
   * ledger projection change — Member sessions stay live (they may work in
   * other Channels), every active Claim on the Channel's Threads releases,
   * and affected Members' Attention clears.
   */
  @Remote('archiveChannel')
  async archiveChannel(request: AgentTeamArchiveChannelRequest): Promise<AgentTeamArchiveChannelResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    const result = await this.requireLedger().archiveChannel({ ...request, actor: agentTeamHumanActor() })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Create a durable Member and atomically grant its declared initial Channels. */
  @Remote('addMember')
  async addMember(request: AgentTeamAddMemberRequest): Promise<AgentTeamAddMemberResult> {
    return this.enqueueAddition(request.requestId, async () => {
      const workspace = this.requireWorkspace(request.workspaceId)
      await this.assertModelRoute(request.model)
      const memberId = `member:${randomUUID()}` as AgentTeamMemberId
      const member: AgentTeamAgentMember = Object.freeze({
        memberId,
        sessionId: SessionId(`agent-team-${randomUUID()}`),
        workspaceId: request.workspaceId,
        handle: request.handle,
        description: request.description,
        presetId: request.presetId,
        ...(request.model === undefined ? {} : { model: Object.freeze({ ...request.model }) }),
        ...(request.capabilities === undefined ? {} : { capabilities: Object.freeze(deepCopyCapabilities(request.capabilities)) }),
        ...(request.instances === undefined ? {} : { instances: request.instances }),
        ...(request.role === undefined ? {} : { role: request.role }),
        privateMemoryPath: dshHomePath('agent-team', 'members', memberMemoryDirectoryName(memberId)),
        state: 'enabled',
      })
      const ledger = this.requireLedger()
      const result = await ledger.addMember({ ...request, actor: agentTeamHumanActor(), member })
      if (result.committed) this.emitCommitted(result.value.receipt)
      const stored = result.value.member
      if (!this.handles.has(stored.memberId)) await this.activateMember(stored, workspace.path)
      // Creation seeds exactly the creation Workspace participation; attach it
      // here (like membersForClient) so the Client never synthesizes it.
      return Object.freeze({ receipt: result.value.receipt, status: this.memberStatus(stored), workspaceIds: ledger.workspacesOf(stored.memberId) })
    })
  }

  /** Commit suspended intent, then run the suspended row of the effect table: the owned AgentHandle is disposed, the Session stays. */
  async suspendMember(request: AgentTeamSetMemberStateRequest): Promise<AgentTeamMemberResult> {
    return this.enqueueLifecycle(request.memberId, async () => {
      const result = await this.requireLedger().suspendMember({ ...request, actor: agentTeamHumanActor() })
      if (result.committed) this.emitCommitted(result.value.receipt)
      await this.convergeMemberEffects(result.value.member)
      return Object.freeze({ receipt: result.value.receipt, status: this.memberStatus(result.value.member) })
    })
  }

  /** Commit enabled intent and restore the exact persisted Session. */
  async resumeMember(request: AgentTeamSetMemberStateRequest): Promise<AgentTeamMemberResult> {
    return this.enqueueLifecycle(request.memberId, async () => {
      const result = await this.requireLedger().resumeMember({ ...request, actor: agentTeamHumanActor() })
      if (result.committed) this.emitCommitted(result.value.receipt)
      this.clearMemberNotificationState(result.value.member.memberId)
      // The suspended Session's log is durable once its retirement completes,
      // and agents.resume() waits for exactly that retirement before loading.
      // Consulting the persistence tree here instead would race the
      // fire-and-forget retirement on Windows, where the JSONL backend
      // publishes directories through transient staging entries that surface
      // as ENOENT mid-walk — so pass the known session rather than re-listing.
      await this.activateMember(result.value.member, undefined, new Set([result.value.member.sessionId]))
      return Object.freeze({ receipt: result.value.receipt, status: this.memberStatus(result.value.member) })
    })
  }



  /**
   * Human resume of a Member's home Session (contract §4, TEST scope). Warm (the Session is
   * still held by the provider and inside its cache TTL) resumes it in place. Cold starts a
   * fresh home Session through the existing renewal, which carries the continuity handoff,
   * and binds the named Thread to it (reason cold-restart). Any other Session is refused:
   * per-Thread sessions are not supported yet.
   */
  @Remote('resumeMemberSession')
  async resumeMemberSession(request: { requestId: AgentTeamRequestId; workspaceId: AgentTeamViewRequest['workspaceId']; memberId: AgentTeamMemberId; sessionId: SessionId; threadRef?: AgentTeamThreadRef }): Promise<AgentTeamResumeMemberSessionResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    const ledger = this.requireLedger()
    const member = ledger.getMember(request.memberId)
    if (member === undefined || !ledger.participatesIn(request.memberId, request.workspaceId)) throw new Error(`unknown Member '${request.memberId}' in workspace '${request.workspaceId}'`)
    if (member.state !== 'enabled') throw new Error(`Agent Member '${member.handle}' is ${member.state}; only enabled Members can resume`)
    if (request.sessionId !== member.sessionId) throw new Error('per-Thread sessions are not supported yet: resumeMemberSession takes only the Member\'s home Session')
    const run = ledger.sessionRun(member.sessionId)
    const resumable = (await this.persistedSessionHeaders()).some(snapshot => snapshot.header.id === member.sessionId)
    const verdict = cacheVerdict({ lastAssistantAt: run?.lastAssistantAt, provider: run?.model?.provider, nowMs: Date.now(), resumable })
    let fallback: AgentTeamColdFallback | undefined
    if (verdict.cache === 'warm') {
      try {
        await this.enqueueLifecycle(member.memberId, async () => {
          if (this.handles.get(member.memberId)?.agent.session.id !== member.sessionId) await this.activateMember(member, undefined, new Set([member.sessionId]))
        })
        return { sessionId: member.sessionId, cache: 'warm', action: 'resumed' }
      } catch (error) {
        // One warm try per Turn: a resume that throws falls back to the single cold start below.
        fallback = { cause: 'resume-failed', triedWarm: true }
        this.ctx.logger.warn(`agent-team: ${this.memberScope(member.memberId)} warm resume for Thread '${request.threadRef ?? 'none'}' failed: ${failureDetail(error)}; taking the cold start`)
      }
    }
    if (!this.handles.has(member.memberId)) {
      // No live Session to start a fresh context from: resume the Member first, then
      // this Thread resumes warm or falls back to cold on its next delivery (one try).
      // Nothing was resumed and nothing was seeded: the result says so (`not-resumed`, no warm try)
      // and still names the Session the Member's ledger row holds, so no caller reads it as a seed.
      const noHandle = { cause: 'no-handle' as const, triedWarm: fallback !== undefined }
      this.ctx.logger.warn(`agent-team: ${this.memberScope(member.memberId)} cold fallback for Thread '${request.threadRef ?? 'none'}' cause ${noHandle.cause}: the Member has no live Session; resume it before continuing`)
      return { sessionId: member.sessionId, cache: 'cold', action: 'not-resumed', coldFallback: noHandle }
    }
    fallback ??= { cause: 'cache-cold', triedWarm: false }
    this.ctx.logger.info(`agent-team: ${this.memberScope(member.memberId)} cold start for Thread '${request.threadRef ?? 'none'}' cause ${fallback.cause}${verdict.cache === 'cold' ? ` (${verdict.reason})` : ''}`)
    // The renewal takes the Member's lifecycle lock itself, so it runs outside any lock held here.
    let sessionId: SessionId
    try {
      const cleared = await this.clearMemberContext({ requestId: request.requestId, workspaceId: request.workspaceId, memberId: request.memberId })
      sessionId = cleared.status.member.sessionId
    } catch (error) {
      // The one cold start failed too: that is the Turn's failure. No second retry, no loop; the room hears of it once.
      this.ctx.logger.warn(`agent-team: ${this.memberScope(member.memberId)} cold start failed after ${fallback.cause}: ${failureDetail(error)}`)
      await this.sendColdStartFailedNotice(member.memberId, member.sessionId, request.requestId, fallback, error).catch(noticeError => {
        this.ctx.logger.warn(`agent-team: ${this.memberScope(member.memberId)} cold-start-failed notice could not be posted: ${failureDetail(noticeError)}`)
      })
      throw error
    }
    if (request.threadRef !== undefined) {
      const latest = ledger.latestThreadSummary(request.threadRef)
      await ledger.bindThreadSession({
        requestId: `${request.requestId}:bind` as AgentTeamRequestId, workspaceId: request.workspaceId, threadRef: request.threadRef, sessionId, reason: 'cold-restart',
        ...(latest === undefined ? {} : { summaryGeneration: latest.generation }),
        actor: { kind: 'member', memberId: member.memberId, handle: member.handle },
      })
      // A7b: seed the next prompt with the latest summary and the tail-10 messages.
      await this.steerAgentFromThread(member.memberId, request.threadRef)
    }
    return { sessionId, cache: 'cold', action: 'seeded-new', coldFallback: fallback }
  }

  /**
   * The Team-room card for a Turn whose single cold fallback also failed: one durable message on the
   * workspace's first live Channel naming the seat and both causes. The requestId derives from the
   * failed resume request, so a repeat resolves to the card already posted. Same host-authored
   * provenance prefix as the poisoned-seat card.
   */
  private async sendColdStartFailedNotice(memberId: AgentTeamMemberId, sessionId: SessionId, resumeRequestId: AgentTeamRequestId, fallback: AgentTeamColdFallback, error: unknown): Promise<void> {
    const ledger = this.ledger
    const member = ledger?.getMember(memberId)
    const workspaceId = ledger?.workspacesOf(memberId)[0]
    if (ledger === undefined || member === undefined || workspaceId === undefined) return
    const channelRef = ledger.view({ workspaceId }).channels[0]?.channelRef
    if (channelRef === undefined) return
    await this.sendMessageAs(agentTeamHumanActor(), {
      requestId: `cold-start-failed:${sessionId}:${resumeRequestId}` as AgentTeamRequestId,
      workspaceId,
      channelRef,
      body: `[agent-team host] Seat could not be started: @${member.handle} fell back to a cold start (${fallback.cause}${fallback.triedWarm ? ', warm resume tried first' : ''}) and that failed too (${failureDetail(error)}) — the Turn is not retried; recover the seat or start it from a new context. @Lead @Architect`,
    })
  }

  /**
   * Human fork of one Thread onto a fresh Session of the same seat (#92 step 4). The new Session is an
   * extra instance slot: a slot with no live Session is preferred, else an idle one is ended first (its
   * other Threads respawn seeded on their next message). The Thread is rebound to that slot and Session
   * durably, and the Session opens with the Thread's bounded memory view: the latest summary plus the
   * newest contiguous lines of its memory tree (one line per Message, oldest lines merged) inside the
   * A7b seed budget. The previous Session keeps its history and finishes any running Turn; new facts
   * on the Thread go to the fork. Only the
   * `summary` seed is supported; a seat with one instance has no slot to fork onto.
   */
  @Remote('forkMemberSession')
  async forkMemberSession(request: { requestId: AgentTeamRequestId; workspaceId: AgentTeamViewRequest['workspaceId']; memberId: AgentTeamMemberId; fromSessionId: SessionId; threadRef: AgentTeamThreadRef; seed: 'summary' | 'full' }): Promise<AgentTeamForkMemberSessionResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    if (request.seed !== 'summary') throw new Error(`forkMemberSession seed '${request.seed}' is not supported yet: only 'summary' is`)
    const ledger = this.requireLedger()
    const member = ledger.getMember(request.memberId)
    if (member === undefined || !ledger.participatesIn(request.memberId, request.workspaceId)) throw new Error(`unknown Member '${request.memberId}' in workspace '${request.workspaceId}'`)
    if (member.state !== 'enabled') throw new Error(`Agent Member '${member.handle}' is ${member.state}; only enabled Members can fork a Session`)
    if (!this.handles.has(member.memberId)) throw new Error(`Agent Member '${member.handle}' has no live Session; resume it before forking`)
    const threadRef = ledger.resolveThreadRefs(request.workspaceId, [request.threadRef])[0]?.threadRef
    if (threadRef === undefined) throw new Error(`unknown Thread '${request.threadRef}' in workspace '${request.workspaceId}'`)
    const ownsSource = request.fromSessionId === member.sessionId
      || this.slotBySessionId.get(request.fromSessionId)?.memberId === member.memberId
      || ledger.threadSessionsOf(threadRef, member.memberId).some(binding => binding.sessionId === request.fromSessionId)
    if (!ownsSource) throw new Error(`Session '${request.fromSessionId}' is not a Session of '${member.handle}'`)
    const instances = memberInstances(member)
    if (instances < 2) throw new Error(`Agent Member '${member.handle}' runs one instance; raise its Instances to fork a Session`)
    const extra = Array.from({ length: instances - 1 }, (_, index) => index + 1)
    const absent = extra.find(slot => !this.slotSpawns.has(slotKey(member.memberId, slot)) && this.slotHandles.get(member.memberId)?.get(slot) === undefined)
    const slot = absent ?? extra.find(candidate => !this.slotBusy(member.memberId, candidate))
    if (slot === undefined) throw new Error(`every extra instance of '${member.handle}' is busy; wait for one to finish or raise its Instances`)
    if (absent === undefined && !(await this.endSlot(member.memberId, slot))) throw new Error(`instance slot ${slot} of '${member.handle}' started work while forking; try again`)
    const actor = { kind: 'member' as const, memberId: member.memberId, handle: member.handle }
    // Like the router's own binding, the instance bind wakes nobody; the seed below is the fork's first input.
    await ledger.bindThreadInstance({
      requestId: `${request.requestId}:instance` as AgentTeamRequestId, workspaceId: request.workspaceId, threadRef, slot, boundAt: new Date().toISOString(), actor,
    })
    this.routedSlots.set(routeKey(member.memberId, threadRef), slot)
    const handle = await this.ensureSlot(member, slot)
    if (handle === undefined) throw new Error(`instance slot ${slot} of '${member.handle}' did not start`)
    const sessionId = handle.agent.id
    const latest = ledger.latestThreadSummary(threadRef)
    // The fork's seed is the Thread's bounded memory view instead of the A7b flat tail: the newest
    // contiguous tree lines cover the whole Thread at the same seed budget, so the fork does not
    // lose what happened between the summary horizon and its last Messages.
    const threadMessages = ledger.threadMessagesAfter(threadRef, 0)
    const seed = buildThreadTreeSeed({
      threadRef,
      ...(latest === undefined ? {} : { summary: { generation: latest.generation, text: latest.text } }),
      messages: threadMessages.map(message => ({ messageRef: message.messageRef, sender: message.sender === AGENT_TEAM_HUMAN_MEMBER_ID ? 'human' : ledger.getMember(message.sender)?.handle ?? String(message.sender), body: message.body })),
    }, { tokens: THREAD_CONTEXT_SEED_TOKEN_BUDGET })
    // The session binding commits before any in-memory claim, so a refused bind leaves the fork unseeded and the
    // ledger authoritative; its wake is emitted only after the seed, so the seed stays the Session's first input.
    const session = await ledger.bindThreadSession({
      requestId: `${request.requestId}:session` as AgentTeamRequestId, workspaceId: request.workspaceId, threadRef, sessionId, reason: 'fork',
      parentSessionId: request.fromSessionId, ...(latest === undefined ? {} : { summaryGeneration: latest.generation }), actor,
    })
    const note = `The Human started this Session for Thread ${threadRef}: you are instance ${slot} of @${member.handle.replace(/^@/, '')}, and new messages in that Thread now come here. Read the Thread before acting, then continue its open work.`
    // The seed covers the Thread: a later delivery to this Session does not seed it again.
    this.seededSlotThreads.set(sessionId, new Set([...(this.seededSlotThreads.get(sessionId) ?? []), threadRef]))
    this.slotActivityThreads.set(slotKey(member.memberId, slot), threadRef)
    handle.agent.followup(createUserMessage({
      content: [{ type: 'text', text: `${seed}\n\n${note}` }],
      source: { kind: AGENT_TEAM_PLUGIN_ID, form: 'notice', summary: 'Forked Thread Session' },
    }))
    if (session.committed) this.emitCommitted(session.value.receipt)
    this.ctx.logger.info(`agent-team: ${this.memberScope(member.memberId, sessionId)} Thread '${threadRef}' forked from Session '${request.fromSessionId}' onto instance slot ${slot}, seeded from ${latest === undefined ? 'no summary' : `summary generation ${latest.generation}`} + ${threadMessages.length} Message(s)`)
    return Object.freeze({ sessionId, slot })
  }

  /**
   * Operator nudge for a Member that stopped making progress: steer a
   * continuation prompt into its live session, rebuild it after an orphaned
   * preset composition, or re-run activation when no live session exists.
   * Runtime-only — no ledger operation, no suspend. Taking over manually also
   * cancels any pending automatic recovery episode. A non-enabled Member
   * still holding a live handle is an interrupted suspend/archive/remove,
   * not a stalled one; recovery finishes that cleanup instead of nudging it.
   */
  @Remote('recoverMember')
  async recoverMember(request: AgentTeamRecoverMemberRequest): Promise<AgentTeamRecoverMemberResult> {
    this.requireAccepting()
    const member = this.requireLedger().getMember(request.memberId)
    if (member === undefined || !this.requireLedger().participatesIn(request.memberId, request.workspaceId)) throw new Error(`unknown Member '${request.memberId}' in workspace '${request.workspaceId}'`)
    this.recovery.stopTracking(request.memberId, 'manual')
    const handle = this.handles.get(request.memberId)
    // A committed renewal or rollover whose retire or activation never finished
    // is what leaves a Member with no live generation on its binding, or with
    // the retired generation still live: this explicit recovery path finishes
    // that recorded transition rather than restarting a Session the ledger has
    // already moved off. Every other stranded case keeps its old behavior.
    const stranded = handle === undefined || handle.agent.id !== member.sessionId
    const recordedTransition = this.requireLedger().lastTransitionForMember(request.memberId)
    if (stranded && member.state === 'enabled' && recordedTransition !== undefined) {
      this.ctx.logger.info(`agent-team: finishing the recorded Session transition for ${this.memberScope(request.memberId, recordedTransition.targetSessionId)} previousSession '${recordedTransition.previousSessionId}'`)
      const settled = await this.enqueueLifecycle(request.memberId, async () => {
        await this.finishMemberTransition(request.memberId)
        return this.requireLedger().getMember(request.memberId) ?? member
      })
      return Object.freeze({ status: this.memberStatus(settled) })
    }
    // A live handle on a non-enabled Member is the residue of a suspend,
    // archive, or removal whose disposal failed after its commit: the
    // durable state already says no live generation, so explicit recovery
    // re-runs that state's effects rather than feeding the stray generation
    // a resume prompt or rebuilding it as if it were enabled.
    if (member.state !== 'enabled' && handle !== undefined) {
      this.ctx.logger.info(`agent-team: finishing the interrupted ${member.state} cleanup for ${this.memberScope(request.memberId)}`)
      const settled = await this.enqueueLifecycle(request.memberId, async () => {
        await this.convergeMemberEffects(member)
        return this.requireLedger().getMember(request.memberId) ?? member
      })
      return Object.freeze({ status: this.memberStatus(settled) })
    }
    // An orphaned composition cannot be steered: its tools are gone, so a
    // continuation prompt reaches an inert Member. Rebuild the Agent in place.
    if (handle !== undefined && this.ctx.agentPresets.composedPreset(handle.agent.ctx) === undefined) {
      this.ctx.logger.info(`agent-team: rebuilding ${this.memberScope(request.memberId)} after its preset composition was orphaned by a reload`)
      await this.reactivateMember(request.memberId)
      return Object.freeze({ status: this.memberStatus(member) })
    }
    // A failed activation also leaves nothing to steer; re-running it is the
    // only way back. A renewed failure stays non-throwing: the refreshed
    // status carries the activation diagnostic for the sidebar.
    if (handle === undefined) {
      if (member.state !== 'enabled') throw new Error(`Agent Member '${member.handle}' is ${member.state}; only enabled Members can be restarted`)
      this.ctx.logger.info(`agent-team: restarting ${this.memberScope(request.memberId)} after a failed activation`)
      // There is no write-side repair pass anymore: dsh 0.1.7 converts the
      // released V3 history at read time, and this bundle no longer authors
      // the old wrapper shape, so a refusal stays a deterministic failure the
      // retry reports again rather than something the restart heals.
      await this.reactivateMember(request.memberId)
      return Object.freeze({ status: this.memberStatus(member) })
    }
    // Task-11 item 4: a provider-poisoned Session cannot recover by steering —
    // the resume prompt would replay the exact history the provider keeps
    // rejecting with an identical signature before any usage. Report the same
    // error instead of silently re-queuing a Turn that cannot succeed. Session-
    // scoped to the live generation: a renewal or new context already moved
    // past the poisoned history and may steer normally.
    const poison = this.turnRecorder.poisonedVerdict(request.memberId, handle.agent.id)
    if (poison !== undefined) {
      const detail = `same error again: ${poison.failedTurns} consecutive Turns rejected by the provider (${poison.signature}, zero usage); steering would replay it — switch the model or start a new context`
      this.ctx.logger.info(`agent-team: recovery not queued for ${this.memberScope(request.memberId)}: ${detail}`)
      return Object.freeze({ status: this.memberStatus(member), sameError: { detail, failedTurns: poison.failedTurns } })
    }
    this.steerResume(member, this.manualResumeText(), 'operator recovery')
    return Object.freeze({ status: this.memberStatus(member) })
  }

  /**
   * Start one enabled Member from a new context: dispose the live handle,
   * archive the previous Session (its log stays on disk for history), and
   * activate a fresh Session under a new sessionId, so preset, tools, private
   * memory, and model selection all reload while the next turn carries no
   * history. The durable operation moves the Member's sessionId; identity,
   * memory path, and binding survive. A new id is what keeps the Web Client
   * seat live: a disposed generation's resident instance keeps its `removed`
   * bit forever, so renewing under the same id would leave a permanently
   * grayed session view.
   */
  @Remote('clearMemberContext')
  async clearMemberContext(request: AgentTeamClearMemberContextRequest): Promise<AgentTeamClearMemberContextResult> {
    return this.enqueueLifecycle(request.memberId, async () => {
      this.requireAccepting()
      this.requireWorkspace(request.workspaceId)
      const stored = this.requireLedger().getMember(request.memberId)
      if (stored === undefined || !this.requireLedger().participatesIn(request.memberId, request.workspaceId)) throw new Error(`unknown Member '${request.memberId}' in workspace '${request.workspaceId}'`)
      if (stored.state !== 'enabled') throw new Error(`Agent Member '${stored.handle}' is ${stored.state}; only enabled Members can start from a new context`)
      // The fresh id derives from the requestId, so a retried identical
      // request mints the same id and the ledger dedupes it instead of
      // colliding; the format matches addMember's `agent-team-<uuid>`.
      const sessionId = SessionId(`agent-team-${request.requestId}`)

      // A renewal this request already committed IS the desired binding: its
      // retire or activation effects may still be outstanding, so finish them
      // first, then answer with the recorded result either way. A repeat never
      // commits a second binding, and never reports an effect that did not run
      // as though it had — the status below carries that truth.
      if (this.requireLedger().hasCommitted(request.requestId)) {
        try {
          await this.finishMemberTransition(request.memberId)
        } catch (error) {
          this.ctx.logger.warn(`agent-team: could not finish the recorded context renewal for member '${stored.handle}': ${error instanceof Error ? error.message : String(error)}`)
        }
        const recorded = await this.requireLedger().renewMemberSession({ ...request, sessionId, actor: agentTeamHumanActor() })
        const current = this.requireLedger().getMember(request.memberId) ?? stored
        return Object.freeze({ receipt: recorded.value.receipt, status: this.memberStatus(current) })
      }

      const active = this.handles.get(request.memberId)
      if (active === undefined) {
        // With no live generation to retire, an earlier transition may be what
        // left the Member here; finishing it is what lets this request run at
        // all. With none, the ordinary no-session refusal below stands.
        await this.finishMemberTransition(request.memberId)
      }
      const retiring = this.handles.get(request.memberId)
      if (retiring === undefined) throw new Error(`Agent Member '${stored.handle}' has no active session to clear`)
      if (this.runningAgents.has(retiring.agent.id)) throw new Error(`Agent Member '${stored.handle}' is still running; wait for the current turn to end before starting from a new context`)
      const result = await this.requireLedger().renewMemberSession({ ...request, sessionId, actor: agentTeamHumanActor() })
      if (!result.committed) {
        // Another caller recorded this requestId between the check above and
        // the write; report its recorded outcome as the retry path does.
        const current = this.requireLedger().getMember(request.memberId) ?? stored
        return Object.freeze({ receipt: result.value.receipt, status: this.memberStatus(current) })
      }
      this.emitCommitted(result.value.receipt)
      const renewed = result.value.member
      // This request retired the previous generation itself, so the activation
      // is planned rather than recovered: pass the fork parent it just left.
      await this.finishMemberTransition(renewed.memberId, { forkedFrom: stored.sessionId })
      const reactivated = this.handles.get(request.memberId)
      if (reactivated === undefined) {
        // Reactivation failed; the activation diagnostic carries the reason and
        // the durable renewal stays honest about the attempt.
        throw new Error(`Agent Member '${stored.handle}' failed to start a new context: ${this.memberFailures.get(request.memberId)?.activation ?? 'unknown error'}`)
      }
      return Object.freeze({ receipt: result.value.receipt, status: this.memberStatus(renewed) })
    })
  }

  /**
   * Finish one Member's committed Session transition, whichever half a failure
   * interrupted. The ledger already records the binding the Member should run
   * and the Session it left, so only external effects remain and each is
   * derived fresh: a generation still live on the old Session is retired, the
   * retired Session is archived once the registry does not yet report it
   * archived, and the target activates when no live generation runs it.
   *
   * A live handle alone never decides completion — disposal can succeed and
   * leave the archive half owed — so the registry's own archive set is the
   * evidence for that step.
   *
   * `forkedFrom` marks a PLANNED in-process activation (the caller just
   * retired that Session in this same request): `activateMember` reads its
   * absence as a recovered Session that may never have materialized and runs
   * the handoff-reconstruction path. Startup, retry, and explicit recovery
   * therefore leave it unset; only the request that committed the transition
   * supplies it.
   *
   * Callers must already hold the lifecycle queue (or run before any other
   * lifecycle work): this method does not re-enter it.
   */
  private async finishMemberTransition(memberId: AgentTeamMemberId, options?: {
    readonly knownSessions?: ReadonlySet<SessionId>
    readonly forkedFrom?: SessionId
  }): Promise<void> {
    const member = this.requireLedger().getMember(memberId)
    if (member === undefined || member.state !== 'enabled') return
    const transition = this.requireLedger().lastTransitionForMember(memberId)
    if (transition === undefined) return
    const live = this.handles.get(memberId)
    if (live !== undefined && live.agent.id !== member.sessionId) {
      await this.retireMemberGeneration(memberId, live, live.agent.id)
    }
    if (!this.ctx.workspaceRegistry.archivedSessionIds.includes(transition.previousSessionId)) {
      await this.ctx.workspaceRegistry.archiveSession(transition.previousSessionId)
    }
    if (this.handles.get(memberId) === undefined) {
      await this.activateMember(member, undefined, options?.knownSessions, options?.forkedFrom)
    }
  }

  /**
   * Converge one Member's external effects onto its durable lifecycle state
   * — the single effect table every lifecycle operation runs right after its
   * commit and startup re-runs for every non-enabled Member:
   *
   * - `suspended`: no live handle; the Session and private memory stay.
   * - `archived`: no live handle; the Session is hidden from grouping
   *   surfaces while its log and private memory stay on disk.
   * - `inactive`: no live handle; the Session is archived and the private
   *   memory deleted — removeMember's cleanup primitives.
   *
   * `enabled` has no entry here: its effects belong to the recorded Session
   * transition and activation. Every step is derived from the durable state
   * and safe to repeat — the registry's archive set decides whether the
   * hide half is owed, disposal tolerates an absent handle, and removal
   * cleanup force-tolerates an already-cleaned target — so a repeat after a
   * crash or a failed call runs exactly the owed steps and never a second
   * durable write. Callers must already hold the lifecycle queue (or run
   * before any other lifecycle work, as startup does).
   */
  private async convergeMemberEffects(member: AgentTeamAgentMember): Promise<void> {
    if (member.state === 'enabled') return
    await this.disposeMemberSession(member.memberId, member)
    if (member.state === 'archived') {
      if (!this.ctx.workspaceRegistry.archivedSessionIds.includes(member.sessionId)) {
        await this.ctx.workspaceRegistry.archiveSession(member.sessionId)
      }
    } else if (member.state === 'inactive') {
      await this.memberRuntime.cleanupRemovedMember(member)
    }
  }

  /**
   * Retire one Member's previous generation after its durable binding moved
   * onto a new Session id: drop the old handle's transient state, dispose the
   * Agent, and archive the old Session log (which stays on disk for history).
   * Shared by the Human clear path and the model-initiated rollover.
   */
  private async retireMemberGeneration(memberId: AgentTeamMemberId, active: AgentHandle, previousSessionId: SessionId): Promise<void> {
    // Drop the old handle's transient state: pending recovery episodes and
    // error markers belong to the disposed agent, not to the Member.
    this.recovery.stopTracking(memberId, 'session-disposed')
    // The context admission gate stays armed through disposal: input racing
    // the retire window must still be captured for the new generation, and
    // the coordinator drops its own bookkeeping only after the swap settles.
    this.memberBySessionId.delete(previousSessionId)
    await this.waitLogged('wait-external', { label: this.memberLabel(memberId), sessionId: previousSessionId },
      'for the retired Agent to release its Session write path',
      () => active.dispose())
    this.handles.delete(memberId)
    this.modelSelections.delete(memberId)
    this.memberRuntime.forgetMember(memberId)
    this.clearMemberFailure(memberId, 'activation')
    this.clearMemberNotificationState(memberId)
    // The previous log survives on disk; archiving hides it from every
    // grouping surface so one Member keeps exactly one visible Session.
    await this.waitLogged('wait-external', { label: this.memberLabel(memberId), sessionId: previousSessionId },
      'for the Workspace registry to archive the retired Session',
      () => this.ctx.workspaceRegistry.archiveSession(previousSessionId))
  }

  /**
   * Execute one prepared context rollover at a true idle boundary: commit the
   * idempotent Member-actor operation, retire the previous generation, and
   * activate the fresh Session whose first model-facing context is the
   * Member's own handoff. Later non-Team input captured during the transition
   * is delivered after the handoff; the Team Inbox is rederived from the
   * ledger, never copied.
   */
  private async executeMemberTransition(memberId: AgentTeamMemberId, plan: TransitionPlan): Promise<void> {
    await this.enqueueLifecycle(memberId, async () => {
      this.requireAccepting()
      const stored = this.requireLedger().getMember(memberId)
      if (stored === undefined || stored.state !== 'enabled') throw new Error(`Agent Member '${memberId}' cannot roll over: not enabled`)
      if (stored.sessionId !== plan.previousSessionId) throw new Error(`Agent Member '${stored.handle}' is no longer bound to the rolled-over Session`)
      const active = this.handles.get(memberId)
      if (active === undefined) throw new Error(`Agent Member '${stored.handle}' has no active session to roll over`)
      // A racing turn the admission gate rejects still leaves the Agent
      // momentarily running; wait for its convergence instead of failing the
      // swap — the gate guarantees it spends no model request. Host shutdown
      // resolves this wait too; the running recheck below still refuses the
      // swap instead of committing against a turn that never idled.
      if (this.runningAgents.has(active.agent.id)) {
        await this.waitLogged('wait-turn', { label: stored.handle, sessionId: stored.sessionId },
          'for the turn to converge before the Session transition',
          () => Promise.race([active.agent.whenIdle(), this.shutdown.promise]))
      }
      if (this.runningAgents.has(active.agent.id)) throw new Error(`Agent Member '${stored.handle}' is still running; the rollover must wait for idle`)
      // Checkpoint return: resolve the seed before committing anything. A
      // violation found here fails the whole swap with the old generation
      // intact — never a guessed seed over a wrong prefix.
      const seed = plan.checkpointRef === undefined ? undefined : await this.resolveCheckpointSeed(memberId, active.agent, plan.checkpointRef as AgentTeamContextCheckpointRef)
      // Recheck the job guard at the lifecycle commit seam: a job may have
      // started or settled after the tool-time validation.
      const blockingJobs = this.ownedJobsBlockingRollover(active.agent)
      if (blockingJobs.length > 0) {
        throw new Error(`the context rollover is refused: this Member now owns jobs that would not survive the switch (${blockingJobs.join(', ')}); collect or stop them, then retry`)
      }
      const rolled = await this.rolloverSessionForAgent(active.agent, {
        // The engine plan carries the host-derived request id as a plain
        // string; Team's rollover operation vocabulary brands it, and the
        // context-continuity host adapter is its only producer.
        requestId: plan.requestId as AgentTeamRolloverSessionRequest['requestId'],
        workspaceId: stored.workspaceId,
        memberId,
        previousSessionId: plan.previousSessionId,
        newSessionId: plan.newSessionId,
        handoffEventSeq: plan.handoffEventSeq as AgentTeamRolloverSessionRequest['handoffEventSeq'],
        trigger: plan.trigger,
        ...(seed === undefined ? {} : { checkpointRef: seed.checkpointRef, sourceSessionId: seed.sourceSessionId, sourceThroughSeq: seed.sourceThroughSeq }),
      })
      // The durable old-log projection is the carried-input truth: after the
      // old Agent retires, fold its final state and take every post-intent
      // non-Team candidate the old generation never answered. The process
      // capture only accelerates; it is unioned by message id, never allowed
      // to override the fold.
      const preRetireCapture = this.contextManagement.drainCapturedInput(memberId)
      await this.retireMemberGeneration(memberId, active, plan.previousSessionId)
      const finalEvents = active.agent.session.ownEvents()
      const finalState = foldTeamContextProjection(
        finalEvents,
        { sessionId: active.agent.session.id, inheritedEventCount: active.agent.session.inheritedEventCount },
        this.contextProjectionHost,
      )
      const foldedCarried = carriedInputOf(finalState, finalEvents)
      const carriedById = new Map(plan.carriedInput.map(message => [message.id, message]))
      for (const message of foldedCarried) carriedById.set(message.id, message)
      for (const message of preRetireCapture) if (!carriedById.has(message.id)) carriedById.set(message.id, message)
      for (const message of this.contextManagement.drainCapturedInput(memberId)) if (!carriedById.has(message.id)) carriedById.set(message.id, message)
      const carriedInput = [...carriedById.values()]
      // A fresh rollover seeds nothing and points the lineage parent at the
      // previous active Session; a checkpoint return seeds the resolved
      // prefix and parents at the seed source Session instead. Activation
      // defers the ordinary Inbox wake so the handoff is guaranteed to be the
      // new generation's first model-facing context.
      const seedEvents = seed === undefined ? undefined : seed.prefix
      await this.activateMember(rolled.member, undefined, undefined, seed === undefined ? plan.previousSessionId : seed.sourceSessionId, {
        deferNotify: true,
        // The prefix is contiguous from seq 0, so its length is exactly the
        // inherited cut the child folds past.
        ...(seedEvents === undefined ? {} : { seed: seedEvents, inheritedEventCount: SessionLogOffset(seedEvents.length) }),
      })
      const reactivated = this.handles.get(memberId)
      if (reactivated === undefined) {
        throw new Error(`Agent Member '${stored.handle}' failed to activate its next context: ${this.memberFailures.get(memberId)?.activation ?? 'unknown error'}`)
      }
      // The handoff is the first model-facing context of the new generation.
      // It rides the step-priority inbox lane (steer) so a later rederived
      // Inbox notice queues behind it instead of preempting it; carried input
      // follows as its own turn, and the Inbox is rederived from ledger facts.
      reactivated.agent.steer(this.contextManagement.handoffMessageFor(plan))
      for (const message of carriedInput) reactivated.agent.followup(message)
      const notifications = this.requireLedger().notificationFacts(rolled.member.memberId)
      if (notifications.length > 0) {
        this.notifyMember(reactivated.agent, {
          kind: 'transition',
          // The engine plan carries the host-derived request id as a plain string.
          requestId: plan.requestId as AgentTeamRequestId,
          previousSessionId: plan.previousSessionId,
        }, carriedInput.length > 0)
      }
    })
  }

  /** A7b: steer the next prompt with the latest summary and the last 10 messages of a Thread, on a fresh start or cold restart. */
  private async steerAgentFromThread(memberId: AgentTeamMemberId, threadRef: AgentTeamThreadRef): Promise<void> {
    const ledger = this.requireLedger()
    const latest = ledger.latestThreadSummary(threadRef)
    const tail = ledger.threadMessagesAfter(threadRef, 0).slice(-10)
    const seed = buildThreadContextSeed({
      ...(latest === undefined ? {} : { summary: { generation: latest.generation, text: latest.text } }),
      messages: tail.map(message => ({ messageRef: message.messageRef, sender: message.sender === AGENT_TEAM_HUMAN_MEMBER_ID ? 'human' : ledger.getMember(message.sender)?.handle ?? String(message.sender), body: message.body })),
    })
    const handle = this.handles.get(memberId)
    if (handle !== undefined && typeof handle.agent.steer === 'function') {
      const hint = createUserMessage({ content: [{ type: 'text', text: seed }], source: { kind: AGENT_TEAM_PLUGIN_ID, form: 'notice', summary: 'A7b thread context seed' } })
      const result = handle.agent.steer(hint)
      if ((result as unknown) instanceof Promise) await result
    }
  }

  /** Ledger handle for log lines; falls back to the raw id when unknown. */
  private memberLabel(memberId: AgentTeamMemberId): string {
    return this.ledger?.getMember(memberId)?.handle ?? memberId
  }

  /**
   * Run one lifecycle wait and log its class, subject, and duration. Waits are
   * the only lifecycle step whose latency is not the commit's own: with these
   * lines an operator can tell a Member parked on its own turn (`wait-turn`)
   * from one parked on an external service (`wait-external`), while a real
   * failure keeps its own warn line with the same member/session correlation.
   */
  private async waitLogged<T>(
    stage: 'wait-turn' | 'wait-external',
    subject: { readonly label: string; readonly sessionId: SessionId },
    detail: string,
    wait: () => Promise<T>,
  ): Promise<T> {
    const started = Date.now()
    try {
      return await wait()
    } finally {
      this.ctx.logger.info(`agent-team: member '${subject.label}' session '${subject.sessionId}' stage '${stage}' waited ${Date.now() - started}ms ${detail}`)
    }
  }

  /**
   * Cache GC: uploads referenced by a Message survive 72h from upload so
   * Member agents keep a consumption window; orphans (never sent) go after
   * 24h. Runs once at startup and then daily — in-process only, because the
   * cache is transient by design and rebuilds nothing across restarts.
   */
  private startAttachmentGc(ledger: AgentTeamLedger): void {
    const sweep = async (): Promise<void> => {
      await sweepAttachmentCache(attachmentsRoot(), ledger.referencedAttachmentIds(), Date.now())
    }
    void sweep()
    this.attachmentGcTimer = setInterval(() => { void sweep() }, 24 * 60 * 60 * 1000)
    this.attachmentGcTimer.unref?.()
  }

  /**
   * The scheduled Orchestrator digest (issue #134): a Host-side timer, not the
   * dsh `schedule` service — a schedule reminder binds to a sessionId, and a
   * Member's session changes on rollover/renewal, while this scheduler resolves
   * the live handle at every tick. One re-arming `setTimeout`; disposed with the
   * Host in the `agentTeam.dispose` effect and re-armed from the live config on
   * every volatile update and after every tick.
   */
  private startDigestScheduler(): void {
    this.armDigestTimer()
  }

  /** (Re)arm the single digest timer from the live config; a disabled digest leaves no timer. */
  private armDigestTimer(): void {
    if (this.digestTimer !== undefined) clearTimeout(this.digestTimer)
    this.digestTimer = undefined
    // A disposed Host arms nothing: a tick that was still running when the Host
    // shut down re-arms in its `finally`, and that re-arm must not outlive it.
    if (!this.accepting) return
    if (!this.config.digest.enabled.get()) return
    const timer = setTimeout(() => {
      this.digestTimer = undefined
      void this.runDigestTick()
        .catch(error => {
          this.ctx.logger.warn(`agent-team: digest tick failed: ${error instanceof Error ? error.message : String(error)}`)
        })
        .finally(() => { this.armDigestTimer() })
    }, this.digestDelayMs())
    timer.unref?.()
    this.digestTimer = timer
  }

  /** Delay to the next digest tick: the next daily HH:MM when set (invalid values warn and fall back), else the interval. */
  private digestDelayMs(): number {
    const dailyAt = this.config.digest.dailyAt.get()?.trim()
    if (dailyAt !== undefined && dailyAt !== '') {
      if (!DIGEST_DAILY_AT.test(dailyAt)) {
        this.ctx.logger.warn(`agent-team: digest dailyAt '${dailyAt}' is not HH:MM; falling back to intervalMinutes`)
      } else {
        const [hours = 0, minutes = 0] = dailyAt.split(':').map(Number)
        const now = new Date()
        const next = new Date()
        next.setHours(hours, minutes, 0, 0)
        if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1)
        return next.getTime() - now.getTime()
      }
    }
    return Math.min(DIGEST_TIMER_MAX_MS, Math.max(1, Math.floor(this.config.digest.intervalMinutes.get())) * 60_000)
  }

  /**
   * One tick: for every enabled Orchestrator member with a live session, and
   * for each Workspace it participates in, make sure the digest Channel exists
   * and deliver the report-only prompt — idle members get one ordinary turn
   * (`followup`); a busy member is skipped and simply caught by the next tick,
   * because a digest must never steer a running turn.
   */
  private async runDigestTick(): Promise<void> {
    if (!this.accepting) return
    if (!this.config.digest.enabled.get()) return
    const ledger = this.requireLedger()
    const channelName = this.config.digest.channel.get()?.trim() || DIGEST_CHANNEL_DEFAULT
    const windowMinutes = Math.min(DIGEST_INTERVAL_MINUTES_MAX, Math.max(1, Math.floor(this.config.digest.intervalMinutes.get())))
    for (const member of ledger.listMembers()) {
      if (member.state !== 'enabled' || member.role !== 'orchestrator') continue
      const handle = this.handles.get(member.memberId)
      // No live handle (not yet activated, suspended, between generations): the next tick catches it.
      if (handle === undefined) continue
      if (handle.agent.status !== 'idle') continue
      // One digest turn per member per tick. A Member is one Agent, so a second
      // `followup` while the first Workspace's turn runs would steer it. The
      // Workspace rotation is not round-robin: the loop always restarts at the
      // Member's first Workspace, so a Member that works in several Workspaces
      // digests that one Workspace on every tick.
      let delivered = false
      for (const workspaceId of ledger.workspacesOf(member.memberId)) {
        if (delivered) break
        try {
          const channelRef = await this.ensureDigestChannel(ledger, workspaceId, channelName)
          // The Workspace is named in the prompt, not inferred: `team_activity`
          // refuses to guess one for a Member that participates in several.
          const prompt = `Scheduled digest time. Call team_activity with workspace '${workspaceId}' for the last ${windowMinutes} minutes, then post one digest message with team_message to ${channelRef} (#${channelName}, workspace '${workspaceId}') covering: 1) what needs my attention 2) stalled or looping agents 3) cost outliers 4) progress. Report only — do not claim, assign, or change any task, and take no other action.`
          handle.agent.followup(createUserMessage({
            content: [{ type: 'text', text: prompt }],
            source: { kind: AGENT_TEAM_PLUGIN_ID, form: 'notice', summary: DIGEST_NOTICE_SUMMARY },
          }))
          delivered = true
          this.ctx.logger.info(`agent-team: digest prompt delivered to member '${member.handle}' for workspace '${workspaceId}' (window ${windowMinutes}m, channel '${channelName}')`)
        } catch (error) {
          // One Workspace's fault must not hold the other members' digests.
          this.ctx.logger.warn(`agent-team: digest delivery failed for member '${member.handle}' in workspace '${workspaceId}': ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
  }

  /**
   * The digest Channel for one Workspace, by name: the Workspace's existing
   * active Channel when one matches, else created once through the ordinary
   * channel-creation ledger op under a deterministic request id. The lookup
   * reads the Workspace's whole Channel list (no member filter), because the
   * Host owns the Workspace and the Channel may predate this Member's seat in
   * it; the id makes the creation replay-safe, and the Human actor is what
   * every Host-side channel creation uses.
   */
  private async ensureDigestChannel(ledger: AgentTeamLedger, workspaceId: WorkspaceId, name: string): Promise<AgentTeamChannelRef> {
    const view = ledger.view({ workspaceId, topLevelOnly: true, includeActivities: false, direction: 'before' })
    const existing = view.channels.find(channel => channel.state === 'active' && channel.name === name)
    if (existing !== undefined) return existing.channelRef
    const memberIds = ledger.listMembers()
      .filter(candidate => candidate.state === 'enabled' && ledger.participatesIn(candidate.memberId, workspaceId))
      .map(candidate => candidate.memberId)
    const result = await ledger.createChannel({
      requestId: `agent-team:digest:${workspaceId}:${name}` as AgentTeamRequestId,
      workspaceId,
      name,
      description: 'Scheduled team digest (report only).',
      memberIds,
      actor: agentTeamHumanActor(),
    })
    return result.value.channel.channelRef
  }

  private automaticResumeText(): string {
    return 'Your previous turn ended early due to a temporary service error. Please continue the work you were doing before the error.'
  }

  private manualResumeText(): string {
    return 'The operator asked you to resume after the previous turn ended early. Please continue the work you were doing before the error.'
  }

  /**
   * Steer one continuation message into a Member's live session and report the
   * delivery with the same correlation group as every other Member-scoped
   * line. Throws when no handle exists so the coordinator stops tracking;
   * appends the inbox snapshot whenever there is anything new to read, and says
   * so — a steered continuation is queued for the Member's next step, which is
   * not the same claim as the model having read it.
   */
  private steerResume(member: AgentTeamAgentMember, text: string, trigger: 'automatic recovery' | 'operator recovery'): void {
    const handle = this.handles.get(member.memberId)
    if (handle === undefined) throw new Error(`member '${member.handle}' has no active session`)
    const notifications = this.routeToInstances(member, this.requireLedger().notificationFacts(member.memberId))
    this.turnRecorder.noteDelivered(member.memberId, notifications.map(entry => entry.item.thread.threadRef))
    this.noteActivityThread(member.memberId, notifications)
    const body = notifications.length === 0 ? text : `${text}\n\n${this.notificationText(notifications, member.memberId)}`
    const hint = createUserMessage({
      content: [{ type: 'text', text: body }],
      source: { kind: AGENT_TEAM_PLUGIN_ID, form: 'notice', summary: RECOVERY_NOTICE_SUMMARY },
    })
    for (const pending of [...handle.agent.inbox.nextStep, ...handle.agent.inbox.nextTurn]) {
      if (this.isInboxNotice(pending)) handle.agent.inbox.remove(pending.id)
    }
    handle.agent.steer(hint)
    this.ctx.logger.info(`agent-team: ${trigger} continuation steered for ${this.memberScope(member.memberId, handle.agent.session.id)}${notifications.length === 0 ? '' : ` carrying ${this.notificationIdentity(notifications)}`}: it is queued for the Member's next step, not yet read by the model`)
  }

  /** Automatic-recovery wakeup; throwing tells the coordinator the target is gone. */
  private injectRecovery(memberId: AgentTeamMemberId): void {
    const handle = this.handles.get(memberId)
    const agent = handle?.agent
    const member = agent !== undefined ? this.memberForAgent(agent) : undefined
    if (agent === undefined || member === undefined || member.state !== 'enabled') throw new Error(`member '${memberId}' cannot be recovered automatically`)
    this.steerResume(member, this.automaticResumeText(), 'automatic recovery')
  }

  /**
   * Human edit of one Member's mutable facts. A live model selection is
   * updated in place: disposing an Agent emits session/disposed, which makes
   * the Web Client permanently mark the same Session id unavailable even when
   * Team immediately recreates it.
   */
  @Remote('updateMember')
  async updateMember(request: AgentTeamUpdateMemberRequest): Promise<AgentTeamUpdateMemberResult> {
    return this.enqueueLifecycle(request.memberId, async () => {
      await this.assertModelRoute(request.model)
      const previous = this.requireLedger().getMember(request.memberId)
      const result = await this.requireLedger().updateMember({ ...request, actor: agentTeamHumanActor() })
      if (result.committed) this.emitCommitted(result.value.receipt)
      // A replayed request resolves to the member AS IT WAS at its own commit;
      // driving the runtime or the reported status from that history would let
      // a late retry roll back a configuration accepted in the meantime. Apply
      // and report the currently accepted member instead — lifecycle calls
      // serialize, so for a fresh commit it is the row just written.
      const current = this.requireLedger().getMember(request.memberId)
      if (current === undefined) throw new Error(`Agent Member '${request.memberId}' no longer exists`)
      const active = this.handles.get(request.memberId)
      let effect: AgentTeamMemberEffect = 'deferred:no-live-handle'
      if (active !== undefined) {
        effect = 'already-applied'
        if (!isDeepStrictEqual(previous?.model ?? undefined, current.model ?? undefined)) {
          const selection = this.modelSelections.get(request.memberId)
          if (selection === undefined) throw new Error(`Agent Member '${current.handle}' has no live model selection`)
          selection.current = current.model ?? this.ctx.agentDefaultModel.currentSelection()
          for (const [key, ref] of this.slotSelections) if (key.startsWith(`${request.memberId}#`)) ref.current = selection.current
          this.assertSeatModel(request.memberId, active.agent, 'model change')
          effect = 'applied'
        }
        // A role edit changes the excluded tool surface too: the Orchestrator's
        // restriction is derived from the role, not only from capabilities, so
        // a role swap must reach the same turn-boundary reapply a capability
        // edit uses even when the stored capabilities themselves are unchanged.
        if (!isDeepStrictEqual(previous?.role ?? undefined, current.role ?? undefined) || !this.memberRuntime.appliedCapabilitiesMatch(current.memberId, current.capabilities)) {
          try {
            effect = await this.applyCapabilityEdit(active, current)
          } catch (error) {
            // The rejection stays loud for the caller; the same failure is
            // kept as a routable, member-visible diagnostic (ids in detail)
            // and logged with the same correlation group before it escapes.
            const message = error instanceof Error ? error.message : String(error)
            this.setCapabilityApplyDiagnostic(current.memberId, Object.freeze({
              class: 'capability-apply' as const,
              sessionId: active.agent.session.id,
              detail: `requestId=${request.requestId} operationId=${result.value.receipt.operationId} stage=apply error=${message}`,
            }))
            this.ctx.logger.warn(`agent-team: capability apply failed for member '${this.memberLabel(current.memberId)}' session '${active.agent.session.id}' requestId '${request.requestId}' operationId '${result.value.receipt.operationId}' stage 'apply': ${message}`)
            throw error
          }
        }
        // The failure slot exists to bridge the gap until the stored intent is
        // actually in force; an already-applied row retires a stale one too.
        if (this.memberRuntime.appliedCapabilitiesMatch(current.memberId, current.capabilities)) {
          this.clearMemberFailure(current.memberId, 'capabilityApply')
        }
      }
      return Object.freeze({ receipt: result.value.receipt, status: this.memberStatus(current), effect })
    })
  }

  /**
   * Live-apply a capability edit at a turn boundary: while the Agent runs, the
   * current turn keeps its schemas and catalog; the swap happens once idle,
   * so the next step recomputes schemas from the new restriction and the
   * durable replacement skill catalog from the new selection, with the same
   * Session and history surviving. Suspend/remove during the wait cancels
   * the swap — the disposed handle released the old restriction already and
   * no disposer leaks.
   */
  private async applyCapabilityEdit(active: AgentHandle, stored: AgentTeamAgentMember): Promise<'applied' | 'deferred:generation-changed'> {
    const memberId = stored.memberId
    const started = Date.now()
    const waited = await this.memberRuntime.awaitTurnBoundary(active)
    if (waited) {
      // Only real waits are logged: an edit applied to an already-idle Member
      // spends no time here and would only add noise.
      this.ctx.logger.info(`agent-team: member '${stored.handle}' session '${stored.sessionId}' stage 'wait-turn' waited ${Date.now() - started}ms for its turn boundary before applying the stored configuration`)
    }
    if (waited && this.handles.get(memberId) !== active) {
      // The wait resolved because the old generation was disposed, not
      // because the turn ended; the ledger intent applies at the next
      // activation instead. Unreachable while handle slots only ever change
      // inside this same lifecycle queue (a parked edit holds it) — kept as
      // the guard for any future out-of-queue swap, not as dead weight.
      return 'deferred:generation-changed'
    }
    this.memberRuntime.reapplyMemberToolPolicy(stored)
    this.memberRuntime.swapSkillSelection(memberId, stored.capabilities?.skills?.allow)
    this.memberRuntime.recordAppliedCapabilities(memberId, stored.capabilities)
    return 'applied'
  }

  /** Irreversibly remove one Member, archive its Session, and delete its private namespace. */
  async removeMember(request: AgentTeamRemoveMemberRequest): Promise<AgentTeamRemoveMemberResult> {
    return this.enqueueLifecycle(request.memberId, async () => {
      const result = await this.requireLedger().removeMember({ ...request, actor: agentTeamHumanActor() })
      if (result.committed) this.emitCommitted(result.value.receipt)
      await this.convergeMemberEffects(result.value.member)
      return result.value
    })
  }

  /**
   * Archive one Member: commit the archival, stop its live session (disposal
   * only — private memory and the Session log stay on disk for a future
   * restore), and archive the Session from every grouping surface. Like
   * removal, all active Claims release and the Member's Attention clears.
   */
  @Remote('archiveMember')
  async archiveMember(request: AgentTeamArchiveMemberRequest): Promise<AgentTeamArchiveMemberResult> {
    return this.enqueueLifecycle(request.memberId, async () => {
      const result = await this.requireLedger().archiveMember({ ...request, actor: agentTeamHumanActor() })
      if (result.committed) this.emitCommitted(result.value.receipt)
      await this.convergeMemberEffects(result.value.member)
      return result.value
    })
  }

  /** Human-only Task resolution. Business fences are returned as typed outcomes. */
  @Remote('changeTask')
  async changeTask(request: AgentTeamTaskRequest): Promise<AgentTeamTaskResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    const result = await this.requireLedger().changeTask({ ...request, actor: agentTeamHumanActor() })
    this.emitCommittedOutcome(result)
    return result.value
  }

  /**
   * Human-only Task creation with an opening Message; the Task may start unassigned.
   * The body is not scanned for `@mentions`: assigning the Task is how a board Task
   * addresses a Member.
   */
  @Remote('createTask')
  async createTask(request: AgentTeamCreateTaskRequest): Promise<AgentTeamCreateTaskResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    try {
      const metadata = await this.resolveMessageAttachments(request)
      const result = await this.requireLedger().createTask({
        ...request, body: this.appendAttachmentLines(request.body, metadata),
        ...(metadata.length === 0 ? {} : { resolvedAttachments: metadata }),
        actor: agentTeamHumanActor(),
      })
      this.emitCommittedOutcome(result)
      return result.value
    } catch (error) {
      await this.dropUnreferencedPrepared(request, error)
      throw assignableRemoteError(error)
    }
  }

  /**
   * Human-only Task field update, fenced by the Thread revision only (no unread-Thread fence: board
   * fields are metadata). A change of assignee commits an `assign` Activity that wakes the assignee.
   */
  @Remote('updateTask')
  async updateTask(request: AgentTeamUpdateTaskRequest): Promise<AgentTeamUpdateTaskResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    try {
      const result = await this.requireLedger().updateTask({ ...request, actor: agentTeamHumanActor() })
      this.emitCommittedOutcome(result)
      return result.value
    } catch (error) {
      throw assignableRemoteError(error)
    }
  }

  /**
   * Human-only: add one Board list to the Workspace's status catalog.
   *
   * There is no workspace role in this codebase — `member:human` is the only
   * Human identity and every write already passes `agentTeamHumanActor()` — so
   * "workspace admins only" is the Human, and the board offers the control to
   * that one reader.
   */
  @Remote('createStatus')
  async createStatus(request: AgentTeamCreateStatusRequest): Promise<AgentTeamStatusResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    try {
      const result = await this.requireLedger().createStatus({ ...request, actor: agentTeamHumanActor() })
      this.emitCommittedOutcome(result)
      return result.value
    } catch (error) {
      throw assignableRemoteError(error)
    }
  }

  /** Human-only: rename a custom Board list, and optionally re-categorise it. The key never moves. */
  @Remote('updateStatus')
  async updateStatus(request: AgentTeamUpdateStatusRequest): Promise<AgentTeamStatusResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    try {
      const result = await this.requireLedger().updateStatus({ ...request, actor: agentTeamHumanActor() })
      this.emitCommittedOutcome(result)
      return result.value
    } catch (error) {
      throw assignableRemoteError(error)
    }
  }

  /** Human-only: archive a custom Board list; refused while it still holds cards. */
  @Remote('archiveStatus')
  async archiveStatus(request: AgentTeamArchiveStatusRequest): Promise<AgentTeamStatusResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    try {
      const result = await this.requireLedger().archiveStatus({ ...request, actor: agentTeamHumanActor() })
      this.emitCommittedOutcome(result)
      return result.value
    } catch (error) {
      throw assignableRemoteError(error)
    }
  }

  /** Human-only promotion of a taskless Thread into a real Task plus public Message. */
  @Remote('promoteThread')
  async promoteThread(request: AgentTeamPromoteThreadRequest): Promise<AgentTeamPromoteThreadResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    const result = await this.requireLedger().promoteThread({ ...request, actor: agentTeamHumanActor() })
    this.emitCommittedOutcome(result)
    return result.value
  }

  /** Human-only Channel membership grant; it never injects historical Thread bodies. */
  @Remote('joinChannel')
  async joinChannel(request: AgentTeamJoinChannelRequest): Promise<AgentTeamJoinChannelResult> {
    const actor = this.humanCall(request.workspaceId)
    const ledger = this.requireLedger()
    if (!ledger.hasCommitted(request.requestId)) this.assertChannelMembersAvailable([request.memberId])
    const result = await ledger.joinChannel({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Human-only Channel membership removal and Channel-scoped cleanup. */
  @Remote('removeChannelMember')
  async removeChannelMember(request: AgentTeamRemoveChannelMemberRequest): Promise<AgentTeamRemoveChannelMemberResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().removeChannelMember({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Human-only Workspace participation grant; a pure relation — no Session moves. */
  @Remote('joinWorkspace')
  async joinWorkspace(request: AgentTeamJoinWorkspaceRequest): Promise<AgentTeamJoinWorkspaceResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().joinWorkspace({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Human-only Workspace participation withdrawal and Workspace-scoped cleanup. */
  @Remote('leaveWorkspace')
  async leaveWorkspace(request: AgentTeamLeaveWorkspaceRequest): Promise<AgentTeamLeaveWorkspaceResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().leaveWorkspace({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Human top-level Thread start; asTask attaches an optional Task overlay. */
  @Remote('sendMessage')
  async sendMessage(request: AgentTeamSendMessageRequest): Promise<AgentTeamSendMessageResult> {
    return this.sendMessageAs(this.humanCall(request.workspaceId), request)
  }

  /**
   * Resolve uploaded ids and agent-supplied absolute paths into one attachment
   * metadata list. Paths are all validated before anything is copied, so one
   * rejection leaves the cache untouched and the message uncommitted. Each copy
   * takes the id its request derives, so a retry converges on the entry the
   * first attempt prepared instead of writing an orphan.
   */
  private async resolveMessageAttachments(request: { readonly requestId: AgentTeamRequestId; readonly attachments?: readonly AgentTeamAttachmentId[] | undefined; readonly attachmentPaths?: readonly string[] | undefined }): Promise<readonly AgentTeamMessageAttachment[]> {
    const fromPaths: AgentTeamMessageAttachment[] = []
    if (request.attachmentPaths !== undefined && request.attachmentPaths.length > 0) {
      for (const absolutePath of request.attachmentPaths) await validatePathAttachment(absolutePath)
      for (const [index, absolutePath] of request.attachmentPaths.entries()) {
        fromPaths.push(Object.freeze(await copyPathAttachment(attachmentsRoot(), absolutePath, pathAttachmentId(request.requestId, index), request.requestId)))
      }
    }
    return [...fromPaths, ...await this.prepareAttachments(request.attachments)]
  }

  /** Verify requested attachment ids against the cache. */
  private async prepareAttachments(requested?: readonly AgentTeamAttachmentId[]): Promise<readonly AgentTeamMessageAttachment[]> {
    if (requested === undefined || requested.length === 0) return []
    const metadata: AgentTeamMessageAttachment[] = []
    for (const attachmentId of requested) {
      const stored = await readAttachment(attachmentsRoot(), attachmentId)
      if (stored === undefined) throw new Error(`attachment '${attachmentId}' is not in the upload cache`)
      metadata.push(Object.freeze({ attachmentId, name: stored.name, byteSize: stored.byteSize, mediaType: stored.mediaType }))
    }
    return metadata
  }

  /**
   * Derive the stored body: one machine-facing `[attachment] <absolute path>`
   * line per attachment appended to the member-facing text.
   */
  private appendAttachmentLines(body: string, metadata: readonly AgentTeamMessageAttachment[]): string {
    const trimmed = body.trim()
    if (metadata.length === 0) return trimmed
    const lines = metadata.map(attachment => `[attachment] ${attachmentPayloadPath(attachment.attachmentId, attachment.name)}`)
    return `${trimmed}\n${lines.join('\n')}`
  }

  /**
   * Upload one composer attachment into the cache; bytes are immutable once
   * written. The requestId is the idempotency key: a retried upload derives
   * the same cache id and replays the original result, while reusing that key
   * for a different payload is refused as a request collision.
   */
  @Remote('putAttachment')
  async putAttachment(request: AgentTeamPutAttachmentRequest): Promise<AgentTeamPutAttachmentResult> {
    this.requireAccepting()
    this.requireWorkspace(request.workspaceId)
    const bytes = Buffer.from(request.bytesBase64, 'base64')
    if (bytes.byteLength === 0) throw new Error('attachment must not be empty')
    if (bytes.byteLength > ATTACHMENT_MAX_BYTES) throw new Error(`attachment exceeds the ${ATTACHMENT_MAX_BYTES} byte limit`)
    const mediaType = sanitizeMediaType(request.mediaType)
    return Object.freeze(await writeRequestScopedAttachment(attachmentsRoot(), request.requestId, request.name, mediaType, bytes))
  }

  /**
   * Read one cached attachment back for client display. A gone entry is the
   * one expected failure on this path, so it carries the stable
   * `team/attachment-not-found` code the Client branches on; anything else
   * (unreadable metadata, filesystem trouble) stays an unknown Host error.
   */
  @Remote('getAttachment')
  async getAttachment(request: AgentTeamGetAttachmentRequest): Promise<AgentTeamGetAttachmentResult> {
    const stored = await readAttachment(attachmentsRoot(), request.attachmentId)
    if (stored === undefined) throw new RemoteError('team/attachment-not-found', `attachment '${request.attachmentId}' is no longer cached`, { attachmentId: request.attachmentId })
    return Object.freeze({ name: stored.name, mediaType: stored.mediaType, byteSize: stored.byteSize, bytesBase64: stored.bytes.toString('base64') })
  }

  /**
   * The long-gap gate's judge, as the Team settings surface states it: whether
   * a judge is reachable, why not when none is, and the thresholds in force.
   * The judge's own fields (key presence, endpoint, model) ride the settings
   * document this row already publishes, so nothing here restates them; the
   * gate's thresholds are row configuration the settings document deliberately
   * omits, which is why the Host resolves an omitted field here rather than
   * letting a second copy of those numbers exist. Two of the three fall back to
   * the engine's own default; the judge's budget falls back to Team's, because
   * that is the number the gate itself is given.
   */
  @Remote('contextJudge')
  contextJudgeForClient(_request: AgentTeamContextJudgeRequest): AgentTeamContextJudgeResult {
    const status = this.contextJudge.status()
    const gate = this.gate
    return Object.freeze({
      ...status,
      gate: Object.freeze({
        tokens: gate.tokens ?? DEFAULT_GATE_TOKENS,
        idleMs: gate.idleMs ?? DEFAULT_GATE_IDLE_MS,
        // No fallback here: this number is the one the gate is given, so a
        // second default could only ever disagree with the gate in force.
        judgeTimeoutMs: gate.judgeTimeoutMs,
      }),
    })
  }

  /**
   * Human profile read for the settings page and footnote: name + avatar
   * reference from this Host row's live Config plus version facts. Human-scoped
   * (the Web Client calls it); agent tools never receive avatar bytes, only the
   * name through team_view. The new-release check stays best-effort and cached —
   * `updateAvailable` is false until a background refresh actually observes a
   * newer published release.
   */
  /**
   * Local environment check for the settings page: which DSH line this Host
   * runs against, and whether that line is inside the range this bundle
   * declares. Human-scoped and read-only — the Client renders the verdict and
   * states the range in words, and nothing here is written back.
   *
   * Synchronous like `humanProfile`: both read the installed manifest once and
   * settle immediately, and the verdict comes from the Harness's own
   * compatibility evaluator rather than a second version comparison written
   * here.
   *
   * The wire type and `EnvironmentReport` keep separate top-level field lists on
   * purpose: the contract states every fact as optional because a Transport may
   * withhold any of them, while the report is the stricter thing the checker
   * guarantees. This assignment is where the compiler holds the two together,
   * and a new required contract field fails it here.
   */
  @Remote('environment')
  environmentForClient(_request: AgentTeamEnvironmentRequest): AgentTeamEnvironmentResult {
    return Object.freeze(reportEnvironment())
  }

  @Remote('humanProfile')
  humanProfileForClient(_request: AgentTeamHumanProfileRequest): AgentTeamHumanProfileResult {
    const profile = this.humanProfile()
    const update = this.humanUpdateCheck.snapshot()
    return Object.freeze({
      name: profile.name,
      ...(profile.avatarRef === undefined ? {} : { avatarRef: profile.avatarRef }),
      version: HUMAN_PROFILE_VERSION,
      repoUrl: HUMAN_PROFILE_REPO_URL,
      updateAvailable: update.updateAvailable,
      ...(update.latestVersion === undefined ? {} : { latestVersion: update.latestVersion }),
    })
  }

  /**
   * Upload one human avatar image into the persistent store. Human-only by
   * construction: only the Web Client calls this Remote, never agent tools.
   * The caller stores the returned ref in settings; bytes never enter the
   * TTL-bound attachment cache.
   */
  @Remote('putHumanAvatar')
  async putHumanAvatar(request: AgentTeamPutHumanAvatarRequest): Promise<AgentTeamPutHumanAvatarResult> {
    this.requireAccepting()
    const bytes = Buffer.from(request.bytesBase64, 'base64')
    return Object.freeze(await writeHumanAvatar(humanAvatarsRoot(), request.name, request.mediaType ?? 'application/octet-stream', bytes))
  }

  /** Read one human avatar back; removed entries throw and the UI falls back to hue/initial. */
  @Remote('getHumanAvatar')
  async getHumanAvatar(request: AgentTeamGetHumanAvatarRequest): Promise<AgentTeamGetHumanAvatarResult> {
    const stored = await readHumanAvatar(humanAvatarsRoot(), request.avatarRef)
    if (stored === undefined) throw new Error(`human avatar '${request.avatarRef}' is no longer stored`)
    return Object.freeze({ name: stored.name, mediaType: stored.mediaType, byteSize: stored.byteSize, bytesBase64: stored.bytes.toString('base64') })
  }

  /** Remove one human avatar entry; the UI falls back to hue/initial afterwards. */
  @Remote('removeHumanAvatar')
  async removeHumanAvatar(request: AgentTeamRemoveHumanAvatarRequest): Promise<AgentTeamRemoveHumanAvatarResult> {
    this.requireAccepting()
    await removeHumanAvatar(humanAvatarsRoot(), request.avatarRef)
    return Object.freeze({ removed: true })
  }

  /**
   * Overwrite the Human profile fields the caller supplies. The Host owns this
   * write because the profile is the Host row's own Config: the schema supplies
   * the shape, this method supplies the two judgements the schema cannot make
   * (a non-empty name, a name no live Member already answers to), and the
   * settings service persists the result into the active profile's patch
   * document and applies it to the running plugin live.
   *
   * No expected revision accompanies the write: the profile is two scalar
   * fields written from the Human's own pages, where the last write wins. This
   * is not a hard boundary around a user-editable document — the settings
   * service's own document opener (and a text editor) can change the stored
   * name without passing here, exactly as the retired section validator could
   * not stop it.
   */
  @Remote('setHumanProfile')
  async setHumanProfile(request: AgentTeamSetHumanProfileRequest): Promise<AgentTeamSetHumanProfileResult> {
    this.requireAccepting()
    const settings = this.ctx.get('settings')
    if (settings === undefined) throw new Error('the settings service is unavailable')
    const name = request.name === undefined ? undefined : assertValidHumanName(request.name)
    if (name !== undefined) this.validateHumanProfile({ name })
    const ops: SettingsPathOp[] = []
    if (name !== undefined) ops.push({ op: 'set', path: ['name'], value: name })
    if (request.avatarRef === null) ops.push({ op: 'unset', path: ['avatarRef'] })
    else if (request.avatarRef !== undefined) ops.push({ op: 'set', path: ['avatarRef'], value: request.avatarRef })
    if (ops.length !== 0) {
      // The settings namespace IS this Host row's id in the composition, and it
      // must be addressed by that name rather than by `ctx.fiber.entry` here: a
      // Remote call runs under its caller's context, whose fiber entry is the
      // RPC gateway's row (`typert-gateway`), which the settings service then
      // looks up as an unrelated plugin. shipping.spec.ts pins the constant to
      // the row `cordis.patch.yml` declares.
      await settings.mutate(HUMAN_PROFILE_SETTINGS_NAMESPACE, ops)
    }
    return Object.freeze({ ...this.humanProfile() })
  }

  /** Human existing-Thread reply; unread and revision conflicts are business outcomes. */
  @Remote('reply')
  async reply(request: AgentTeamReplyRequest): Promise<AgentTeamReplyResult> {
    return this.replyAs(this.humanCall(request.workspaceId), request)
  }

  /** Human's personal Attention operation. */
  @Remote('changeAttention')
  async changeAttention(request: AgentTeamThreadAttentionRequest): Promise<AgentTeamThreadAttentionResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().changeAttention({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Human Inbox projection; the Web Client consumes the direct-only slice as its mention queue. */
  @Remote('inbox')
  inbox(request: AgentTeamInboxRequest): AgentTeamInbox {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().inbox(agentTeamHumanActor(), request)
  }

  /** Human's durable, atomically acknowledged Thread read. */
  @Remote('readThread')
  async readThread(request: AgentTeamThreadReadRequest): Promise<AgentTeamThreadReadResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().readThread({ ...request, actor })
    // A read that made no progress commits no operation and carries no receipt.
    const receipt = result.committed ? result.value.receipt : undefined
    if (receipt !== undefined) this.emitCommitted(receipt)
    return result.value
  }

  /** Human-only durable Attention observations for one Thread. */
  @Remote('threadObservations')
  threadObservations(request: AgentTeamThreadObservationsRequest): AgentTeamThreadObservations {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().threadObservations(agentTeamHumanActor(), request)
  }

  /** Human's non-mutating bounded Thread history. */
  @Remote('threadHistory')
  threadHistory(request: AgentTeamThreadHistoryRequest): AgentTeamThreadHistory {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().threadHistory(agentTeamHumanActor(), request)
  }

  /** Human's per-seat Session runs in one Thread: the active run and the history of runs (contract §4). */
  @Remote('threadSessions')
  threadSessions(request: { workspaceId: AgentTeamViewRequest['workspaceId']; threadRef: AgentTeamThreadRef }): readonly AgentTeamThreadSessionRuns[] {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().threadSessionRuns(request.threadRef)
  }

  /** Human's per-Member Session list, newest first, with each Session's folded stats row. */
  @Remote('memberSessions')
  memberSessions(request: { workspaceId: AgentTeamViewRequest['workspaceId']; memberId: AgentTeamMemberId }): { current: SessionId | null; runs: readonly AgentTeamSessionRun[] } {
    this.requireWorkspace(request.workspaceId)
    const ledger = this.requireLedger()
    if (ledger.getMember(request.memberId) === undefined) throw new Error(`Member '${request.memberId}' is not known to this Team`)
    return { current: ledger.getMember(request.memberId)?.sessionId ?? null, runs: ledger.memberSessionRuns(request.memberId) }
  }

  /** One Session's folded stats row, plus this host's count of Turns it did not record (the sessionStats contract). */
  @Remote('sessionStats')
  sessionStats(request: { workspaceId: AgentTeamViewRequest['workspaceId']; sessionId: SessionId }): { run: AgentTeamSessionRun | null; unrecorded: { failed: number; unprovable: number } } {
    this.requireWorkspace(request.workspaceId)
    return { run: this.requireLedger().sessionRun(request.sessionId) ?? null, unrecorded: this.unrecordedTurns() }
  }

  /** Per-reply stats for one Thread: only replies inside a recorded Turn window; read-only. */
  @Remote('threadReplyStats')
  threadReplyStats(request: { workspaceId: AgentTeamViewRequest['workspaceId']; threadRef: AgentTeamThreadRef }): readonly AgentTeamThreadReplyStat[] {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().threadReplyStats(request.threadRef)
  }

  /**
   * Room-activity read: one Channel's or one Thread's derived activity (contract §19.1). Read-only —
   * no receipt, no unread change, no wake, no new operation. The scope is resolved by the ledger,
   * so an unknown Channel or Thread and an archived Channel all reject with the same typed
   * not-found every other read uses.
   */
  @Remote('roomActivity')
  roomActivity(request: AgentTeamRoomActivityRequest): AgentTeamRoomActivityResult {
    this.requireWorkspace(request.workspaceId)
    try {
      return this.requireLedger().roomActivity(request)
    } catch (error) {
      throw new RemoteError('team/room-activity-not-found', error instanceof Error ? error.message : String(error), request.threadRef === undefined ? { channelRef: request.channelRef } : { channelRef: request.channelRef, threadRef: request.threadRef })
    }
  }

  /**
   * Workspace-activity read: the room-activity fold over every Channel of one Workspace (contract
   * §19.1), plus the per-day spend buckets. Read-only — no receipt, no unread change, no wake, no
   * new operation. Needs no Channel ref, so it answers before any Channel exists: an empty
   * Workspace is a valid empty aggregate, and only an unknown Workspace rejects.
   */
  @Remote('workspaceActivity')
  workspaceActivity(request: AgentTeamWorkspaceActivityRequest): AgentTeamWorkspaceActivity {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().workspaceActivity(request)
  }

  /** Errored-Turn notices of one Thread for the human view, every notice kept; read-only (no receipt, no unread change, no wake). */
  @Remote('threadTurnFailures')
  threadTurnFailures(request: { workspaceId: AgentTeamViewRequest['workspaceId']; threadRef: AgentTeamThreadRef }): readonly AgentTeamThreadTurnFailure[] {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().threadTurnFailures(request.threadRef)
  }

  /** Return the existing bounded public Workspace discovery projection. */
  /** Human read of one whole Team Document. */
  @Remote('doc')
  doc(request: AgentTeamDocRequest): AgentTeamDocView {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().doc(agentTeamHumanActor(), request)
  }

  /** Human Doc rows for one Thread or one Channel, or for Doc refs cited in Message bodies. */
  @Remote('docs')
  docs(request: AgentTeamDocsRequest): AgentTeamDocsResult {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().docs(agentTeamHumanActor(), request)
  }

  /** Human read of every version of one Doc section, newest first. */
  @Remote('docSectionHistory')
  docSectionHistory(request: AgentTeamDocSectionHistoryRequest): AgentTeamDocSectionHistory {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().docSectionHistory(agentTeamHumanActor(), request)
  }

  /** Human edit of one Doc section, or a restore of an earlier version; a stale Doc revision is a business outcome. */
  @Remote('writeDocSection')
  async writeDocSection(request: AgentTeamWriteDocSectionRequest): Promise<AgentTeamWriteDocSectionResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().writeDocSection({ ...request, actor })
    this.emitCommittedOutcome(result)
    return result.value
  }

  /**
   * Human close or reopen of one issue comment thread, fenced by the Thread
   * revision on screen; a stale revision is a business outcome. The ledger
   * also admits the comment's author and the Task's assignee; this remote is
   * the Human's, because the Human owns the issue view's comment surface.
   */
  @Remote('resolveComment')
  async resolveComment(request: AgentTeamResolveCommentRequest): Promise<AgentTeamResolveCommentResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().resolveComment({ ...request, actor })
    if (result.committed && result.value.kind === 'committed') this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Human close of one comment thread; a pending Human comment in it is withdrawn. */
  @Remote('resolveDocComment')
  async resolveDocComment(request: AgentTeamResolveDocCommentRequest): Promise<AgentTeamResolveDocCommentResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().resolveDocComment({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Human comment on one Doc passage; it stays pending until the Human's next verdict. */
  @Remote('commentDoc')
  async commentDoc(request: AgentTeamCommentDocRequest): Promise<AgentTeamDocCommentResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().commentDoc({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Human verdict on one Doc revision; its Thread notice wakes the author. A stale revision is a business outcome. */
  @Remote('reviewDoc')
  async reviewDoc(request: AgentTeamReviewDocRequest): Promise<AgentTeamDocNoticeResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().reviewDoc({ ...request, actor })
    this.emitCommittedOutcome(result)
    return result.value
  }

  /** Human read of the decision cards of one Thread, oldest first. */
  @Remote('decisions')
  decisions(request: AgentTeamDecisionsRequest): AgentTeamDecisionsResult {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().decisions(agentTeamHumanActor(), request)
  }

  /** Human read of the decision records of one Task, oldest first. */
  @Remote('decisionRecords')
  decisionRecords(request: AgentTeamDecisionRecordsRequest): AgentTeamDecisionRecordsResult {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().decisionRecords(agentTeamHumanActor(), request)
  }

  /** Human answer to one open decision card; its Thread notice wakes the asker. */
  @Remote('answerDecision')
  async answerDecision(request: AgentTeamAnswerDecisionRequest): Promise<AgentTeamDecisionNoticeResult> {
    const actor = this.humanCall(request.workspaceId)
    const result = await this.requireLedger().answerDecision({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /**
   * Agent answer to one open decision card addressed to it. The seat may
   * answer only its own card; the Host fills the actor from the Session.
   */
  async answerDecisionForAgent(agent: Agent, request: AgentTeamAnswerDecisionRequest): Promise<AgentTeamDecisionNoticeResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().answerDecision({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  @Remote('view')
  view(request: AgentTeamViewRequest): AgentTeamView {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().view(request)
  }

  /** Human's read model for one issue: the seven regions in one snapshot. */
  @Remote('issueView')
  async issueView(request: AgentTeamIssueViewRequest): Promise<AgentTeamIssueView> {
    this.requireWorkspace(request.workspaceId)
    return this.requireLedger().issueView(agentTeamHumanActor(), request)
  }

  /** Agent-only top-level Thread start. Workspace identity is verified against the live binding. */
  async sendMessageForAgent(agent: Agent, request: AgentTeamSendMessageRequest): Promise<AgentTeamSendMessageResult> {
    return this.sendMessageAs(this.memberCall(agent, request.workspaceId), request)
  }

  /** Agent-only existing-Thread reply. */
  async replyForAgent(agent: Agent, request: AgentTeamReplyRequest): Promise<AgentTeamReplyResult> {
    return this.replyAs(this.memberCall(agent, request.workspaceId), request)
  }

  /** Agent-only start of one Team Document in a Thread the Member can work in. */
  async createDocForAgent(agent: Agent, request: AgentTeamCreateDocRequest): Promise<AgentTeamCreateDocResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().createDoc({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /**
   * Agent-only start of one plan: a Doc bound to a Task, in that Task's
   * Thread, while the Task is in its planning phase.
   *
   * The Host resolves the Task's Thread, so the model states the Task and not
   * the Thread the plan lives in; the ledger holds the planning-phase gate.
   */
  async createPlanForAgent(agent: Agent, request: AgentTeamCreatePlanRequest): Promise<AgentTeamCreateDocResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const { task, thread } = this.requireLedger().listClaims(actor, { workspaceId: request.workspaceId, taskRef: request.taskRef })
    const result = await this.requireLedger().createDoc({ requestId: request.requestId, workspaceId: request.workspaceId,
      threadRef: thread.threadRef, taskRef: task.taskRef, title: request.title, outline: request.outline, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /**
   * Agent-only read of one Task's plan and the description it produced.
   *
   * The read converges first: an approved plan whose promotion was dropped is
   * completed here, so the model never reads a stale description.
   */
  async planStatusForAgent(agent: Agent, request: { workspaceId: WorkspaceId; taskRef: AgentTeamTaskRef }): Promise<AgentTeamPlanStatus> {
    const actor = this.memberCall(agent, request.workspaceId)
    const ledger = this.requireLedger()
    ledger.listClaims(actor, { workspaceId: request.workspaceId, taskRef: request.taskRef })
    try {
      await ledger.promoteApprovedPlanDescription(request.workspaceId, request.taskRef)
    } catch {
      // Best-effort by design: the read answers with the description as it is.
    }
    return ledger.planStatus(actor, { workspaceId: request.workspaceId, taskRef: request.taskRef })
  }

  /** Agent-only Doc section write; a stale Doc revision is a business outcome. */
  async writeDocSectionForAgent(agent: Agent, request: AgentTeamWriteDocSectionRequest): Promise<AgentTeamWriteDocSectionResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().writeDocSection({ ...request, actor })
    this.emitCommittedOutcome(result)
    return result.value
  }

  /** Agent-only comment or reply on a Doc passage. */
  async commentDocForAgent(agent: Agent, request: AgentTeamCommentDocRequest): Promise<AgentTeamDocCommentResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().commentDoc({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Agent-only close of one comment thread, typically once a revision answered it. */
  async resolveDocCommentForAgent(agent: Agent, request: AgentTeamResolveDocCommentRequest): Promise<AgentTeamResolveDocCommentResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().resolveDocComment({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Agent-only request for the Human's review; its Thread notice puts the Doc in the Human's Inbox. */
  async submitDocForAgent(agent: Agent, request: AgentTeamSubmitDocRequest): Promise<AgentTeamDocNoticeResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().submitDoc({ ...request, actor })
    this.emitCommittedOutcome(result)
    return result.value
  }

  /** Agent-only decision card; its Thread notice puts the card in the Human's Inbox. */
  async askDecisionForAgent(agent: Agent, request: AgentTeamAskDecisionRequest): Promise<AgentTeamDecisionNoticeResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().askDecision({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  /** Agent-only withdrawal of a card the calling Member asked and no longer needs. */
  async withdrawDecisionForAgent(agent: Agent, request: AgentTeamWithdrawDecisionRequest): Promise<AgentTeamDecisionNoticeResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().withdrawDecision({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  decisionForAgent(agent: Agent, request: AgentTeamDecisionRequest): AgentTeamDecisionView {
    const actor = this.memberActor(agent)
    this.requireAgentWorkspace(actor, request.workspaceId)
    return this.requireLedger().decision(actor, request)
  }

  /** Open decision cards of one Workspace the calling Member participates in; the digest's read path. */
  openDecisionsForAgent(agent: Agent, request: { readonly workspaceId: WorkspaceId }): readonly AgentTeamDecisionView[] {
    this.requireAgentWorkspace(this.memberActor(agent), request.workspaceId)
    return this.requireLedger().openDecisions(request.workspaceId)
  }

  /**
   * Agent-only bounded wait for the Human on one Thread: resolves with the
   * first value `settled` reads, or undefined once `timeoutMs` passes or the
   * caller's signal aborts. The Thread's own change scope drives each check, so
   * the wait reads nothing between commits and never holds the ledger.
   */
  async waitInThreadForAgent<T>(agent: Agent, request: { readonly workspaceId: WorkspaceId; readonly threadRef: AgentTeamThreadRef },
    settled: () => T | undefined, timeoutMs: number, signal?: AbortSignal): Promise<T | undefined> {
    this.requireAgentWorkspace(this.memberActor(agent), request.workspaceId)
    const stop = new AbortController()
    const timer = setTimeout(() => { stop.abort() }, timeoutMs)
    const onAbort = (): void => { stop.abort() }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      for await (const _change of this.changes({ scope: { kind: 'thread', threadRef: request.threadRef } }, stop.signal)) {
        const value = settled()
        if (value !== undefined) return value
      }
      return settled()
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  docForAgent(agent: Agent, request: AgentTeamDocRequest): AgentTeamDocView {
    const actor = this.memberActor(agent)
    this.requireAgentWorkspace(actor, request.workspaceId)
    return this.requireLedger().doc(actor, request)
  }

  docSectionHistoryForAgent(agent: Agent, request: AgentTeamDocSectionHistoryRequest): AgentTeamDocSectionHistory {
    const actor = this.memberActor(agent)
    this.requireAgentWorkspace(actor, request.workspaceId)
    return this.requireLedger().docSectionHistory(actor, request)
  }

  docsForAgent(agent: Agent, request: AgentTeamDocsRequest): AgentTeamDocsResult {
    const actor = this.memberActor(agent)
    this.requireAgentWorkspace(actor, request.workspaceId)
    return this.requireLedger().docs(actor, request)
  }

  /**
   * Agent-only: bind this seat's turns in one Thread to a Session (§3.1). The actor is the
   * calling seat, never a request field, so a request naming another Member binds only the caller.
   */
  async bindThreadSessionForAgent(agent: Agent, request: Omit<AgentTeamBindThreadSessionRequest, 'actor'>): Promise<AgentTeamThreadSessionBinding> {
    const actor = this.memberCall(agent, request.workspaceId)
    const ledger = this.requireLedger()
    // A7b: record which summary generation seeded this binding when starting fresh.
    const summaryGeneration = request.reason === 'start' || request.reason === 'cold-restart'
      ? (ledger.latestThreadSummary(request.threadRef)?.generation ?? request.summaryGeneration)
      : request.summaryGeneration
    const result = await ledger.bindThreadSession({ ...request, ...(summaryGeneration === undefined ? {} : { summaryGeneration }), actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    if (request.reason === 'start' || request.reason === 'cold-restart') {
      await this.steerAgentFromThread(actor.memberId, request.threadRef)
    }
    return result.value.binding
  }

  /**
   * Task-16 per-Thread binding: after a delivery is queued, record which Session now carries each
   * delivered Thread for this seat (§3.1). A Thread with no binding opens `start`; a Thread whose
   * active binding names another Session (the seat was renewed, rolled over or cold-restarted since)
   * opens `cold-restart` and the `stale-binding` cause is logged. A Thread already bound to this
   * Session records nothing, and the request id is derived from (seat, Thread, Session), so a repeated
   * delivery is idempotent. The closed reason enum is untouched; the cause rides the log line only.
   * Failures are logged and never block or fail the delivery.
   */
  private bindDeliveredThreads(member: AgentTeamAgentMember, sessionId: SessionId, notifications: ReturnType<AgentTeamLedger['notificationFacts']>): void {
    const ledger = this.requireLedger()
    for (const { item } of notifications) {
      const threadRef = item.thread.threadRef
      const active = ledger.threadSessionsOf(threadRef, member.memberId).at(-1)
      if (active?.sessionId === sessionId) continue
      const reason: AgentTeamBindThreadSessionRequest['reason'] = active === undefined ? 'start' : 'cold-restart'
      const latest = ledger.latestThreadSummary(threadRef)
      if (active !== undefined) {
        const fallback: AgentTeamColdFallback = { cause: 'stale-binding', triedWarm: false }
        this.ctx.logger.info(`agent-team: ${this.memberScope(member.memberId, sessionId)} Thread '${threadRef}' was bound to Session '${active.sessionId}'; cold fallback cause ${fallback.cause}`)
      }
      void ledger.bindThreadSession({
        requestId: `deliver-bind:${member.memberId}:${threadRef}:${sessionId}` as AgentTeamRequestId,
        workspaceId: item.workspaceId, threadRef, sessionId, reason,
        ...(latest === undefined ? {} : { summaryGeneration: latest.generation }),
        actor: { kind: 'member', memberId: member.memberId, handle: member.handle },
      }).then(result => {
        if (result.committed) this.emitCommitted(result.value.receipt)
      }, (error: unknown) => {
        this.ctx.logger.warn(`agent-team: ${this.memberScope(member.memberId, sessionId)} could not bind Thread '${threadRef}' to its Session (${reason}): ${failureDetail(error)}; the next delivery records it`)
      })
    }
  }

  /** Agent-only personal Attention change. */
  async changeAttentionForAgent(agent: Agent, request: AgentTeamThreadAttentionRequest): Promise<AgentTeamThreadAttentionResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().changeAttention({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  attentionStatusForAgent(agent: Agent, request: { workspaceId: AgentTeamViewRequest['workspaceId']; threadRef?: AgentTeamThreadAttentionRequest['threadRef'] | undefined; taskRef?: AgentTeamTask['taskRef'] | undefined }): AgentTeamThreadAttentionStatus {
    const actor = this.memberActor(agent)
    this.requireAgentWorkspace(actor, request.workspaceId)
    return this.requireLedger().attentionStatus(actor, request)
  }

  /** Agent-only Claim mutation. */
  async changeClaimForAgent(agent: Agent, request: AgentTeamClaimRequest): Promise<AgentTeamClaimResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().changeClaim({ ...request, actor })
    this.emitCommittedOutcome(result)
    return result.value
  }

  listClaimsForAgent(agent: Agent, request: { workspaceId: AgentTeamViewRequest['workspaceId']; taskRef: AgentTeamTask['taskRef'] }): AgentTeamClaimList {
    const actor = this.memberActor(agent)
    this.requireAgentWorkspace(actor, request.workspaceId)
    return this.requireLedger().listClaims(actor, request)
  }

  inboxForAgent(agent: Agent, request: { readonly workspaceId?: WorkspaceId; readonly limit?: number }): AgentTeamInbox {
    const actor = this.memberActor(agent)
    if (request.workspaceId === undefined) return this.requireLedger().memberInbox(actor, request)
    this.requireAgentWorkspace(actor, request.workspaceId)
    return this.requireLedger().inbox(actor, { ...request, workspaceId: request.workspaceId })
  }

  async readThreadForAgent(agent: Agent, request: AgentTeamThreadReadRequest): Promise<AgentTeamThreadReadResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().readThread({ ...request, actor })
    // A read that made no progress commits no operation and carries no receipt.
    const receipt = result.committed ? result.value.receipt : undefined
    if (receipt !== undefined) this.emitCommitted(receipt)
    const value = result.value
    // Private read-time enrich: an acceptance the reader just acknowledged is
    // a natural Task boundary, so the Host prices the reader's context once,
    // after the durable read has committed. Never a ledger fact, never
    // persisted, and a measurement failure degrades to an explicit
    // `unavailable` — the committed read is never reversed.
    const advice = await this.acceptanceContextAdvice(agent, value)
    return advice === undefined ? value : Object.freeze({ ...value, contextAdvice: advice })
  }

  /**
   * Context advice for one acceptance acknowledged by this read: only when
   * the read carried an unread accept activity AND the Task is still done.
   * Repeat reads (nothing unread), history-style reads, and reopened Tasks
   * carry no advice — the acceptance no longer stands.
   */
  private async acceptanceContextAdvice(agent: Agent, read: AgentTeamThreadReadResult): Promise<AgentTeamContextAdvice | undefined> {
    if (read.task === undefined || read.task.resolution !== 'accepted' || read.task.status !== 'done') return undefined
    const acknowledgedAccept = read.facts.some(entry => entry.unread && entry.fact.kind === 'activity'
      && entry.fact.activity.kind === 'accept')
    if (!acknowledgedAccept) return undefined
    return this.contextAdviceFor(agent)
  }

  /** Price the reading Member's context against its current route's budgets. */
  private async contextAdviceFor(agent: Agent): Promise<AgentTeamContextAdvice> {
    try {
      const limits = await this.routeLimitsForAgent(agent)
      if (limits === undefined) return this.unavailableAdvice()
      const taskBoundaryThreshold = Math.min(ACCEPT_TASK_BOUNDARY_THRESHOLD, limits.handoffAt)
      if (limits.usageTokens >= limits.handoffAt) {
        return Object.freeze({ usageTokens: limits.usageTokens, taskBoundaryThreshold, handoffAt: limits.handoffAt, hardLimit: limits.hardLimit,
          action: 'compact-now',
          guidance: 'You are at or above the handoff budget. Finish the current atomic action and unsettled evidence, then call context_compact with a summary you write yourself — that shortens this generation in place, keeps your recent work verbatim, and is the default. Roll over only when the work has turned a page.' })
      }
      if (limits.usageTokens >= taskBoundaryThreshold) {
        return Object.freeze({ usageTokens: limits.usageTokens, taskBoundaryThreshold, handoffAt: limits.handoffAt, hardLimit: limits.hardLimit,
          action: 'rollover',
          guidance: 'Finish the acceptance closeout, persist only durable reusable conclusions, collect or stop jobs, then call context_rollover with a fresh handoff covering every other active Claim. Do not return to an old checkpoint solely because this Task was accepted.' })
      }
      return Object.freeze({ usageTokens: limits.usageTokens, taskBoundaryThreshold, handoffAt: limits.handoffAt, hardLimit: limits.hardLimit,
        action: 'keep',
        guidance: 'Keep the current context for possible acceptance follow-up. This acceptance is already a timeline boundary; do not create a redundant checkpoint. Record a checkpoint only before the next noisy or risky phase.' })
    } catch {
      // Any measurement failure degrades explicitly; the read stays durable.
      return this.unavailableAdvice()
    }
  }

  private unavailableAdvice(): AgentTeamContextAdvice {
    return Object.freeze({ usageTokens: undefined, taskBoundaryThreshold: undefined, handoffAt: undefined, hardLimit: undefined,
      action: 'unavailable',
      guidance: 'Context usage could not be measured for this acceptance; manage context by your existing pressure policy.' })
  }

  /**
   * Agent-only direct message: append the audit-only dm-sent operation, then
   * inject the body into the recipient's live session. The ledger commit is
   * the durable fact; the injection is a transient runtime effect, so a
   * missing handle or a failed wake returns a structured delivery error while
   * the recorded DM stays durable for the recipient's recovery path.
   */
  async dmForAgent(agent: Agent, request: AgentTeamDmRequest): Promise<AgentTeamDmResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().sendDm({ ...request, actor })
    if (!result.committed) return result.value
    this.emitCommitted(result.value.receipt)
    const recipient = result.value.recipient
    const handle = this.handles.get(recipient.memberId)
    if (handle === undefined) {
      throw new AgentTeamDmDeliveryError(recipient.memberId, recipient.handle, `DM recorded but not delivered: Agent Member '${recipient.handle}' has no live session; it will find the message in its DM history after recovery`)
    }
    try {
      const message = createUserMessage({
        content: [{ type: 'text', text: this.dmRelayText(agent, recipient, request.body.trim(), result.value.receipt.occurredAt, result.value.receipt.operationId, request.workspaceId) }],
        source: { kind: AGENT_TEAM_PLUGIN_ID, form: 'relay' },
      })
      // An idle recipient gets one ordinary turn; a busy one is steered into
      // its current turn — the same wake split subagent continuations use.
      if (handle.agent.status === 'idle') handle.agent.followup(message)
      else handle.agent.steer(message)
    } catch (error) {
      throw new AgentTeamDmDeliveryError(recipient.memberId, recipient.handle, `DM recorded but not delivered: ${error instanceof Error ? error.message : String(error)}`)
    }
    return result.value
  }

  /** Relay body: the DM itself plus one bounded line of adjacent context. */
  private dmRelayText(senderAgent: Agent, recipient: AgentTeamAgentMember, body: string, occurredAt: string, excluding: AgentTeamOperationId, workspaceId: WorkspaceId): string {
    const sender = this.seatMemberForAgent(senderAgent)
    const prior = this.requireLedger().dmHistoryBetween(senderAgent.id, recipient.memberId, excluding)
    const header = `Direct message from @${sender?.handle ?? 'a Team Member'} at ${formatTeamTimestamp(occurredAt)}:`
    const context = prior === undefined ? '' : `\n\n[most recent prior DM between you: ${prior}]`
    return `${header}\nWorkspace: ${workspaceId}\n\n${body}${context}`
  }

  threadHistoryForAgent(agent: Agent, request: AgentTeamThreadHistoryRequest): AgentTeamThreadHistory {
    const actor = this.memberActor(agent)
    this.requireAgentWorkspace(actor, request.workspaceId)
    return this.requireLedger().threadHistory(actor, request)
  }

  /** Live participation addresses; paths remain owned by the Harness registry. */
  workspacesForAgent(agent: Agent): readonly { readonly workspaceId: WorkspaceId; readonly path: string | undefined; readonly default: boolean }[] {
    const actor = this.memberActor(agent)
    const member = this.requireLedger().getMember(actor.memberId)!
    return Object.freeze(this.requireLedger().workspacesOf(actor.memberId).map(workspaceId => Object.freeze({
      workspaceId, path: this.ctx.workspaceRegistry.get(workspaceId)?.path, default: workspaceId === member.workspaceId,
    })))
  }

  /** Agent-only bounded discovery projection; participation list carries registry titles when known. */
  viewForAgent(agent: Agent, request: AgentTeamViewRequest): AgentTeamView {
    const member = this.seatMemberForAgent(agent)
    if (member === undefined) throw new Error('Agent is not an active Team Member')
    if (!this.requireLedger().participatesIn(member.memberId, request.workspaceId)) throw new Error('Member cannot view another Workspace')
    const view = this.requireLedger().view(request, member.memberId)
    return Object.freeze({ ...view, workspaces: Object.freeze(view.workspaces.map(participation => {
      const title = this.ctx.workspaceRegistry.get(participation.workspaceId)?.title
      return title === undefined ? participation : Object.freeze({ ...participation, title })
    })) })
  }

  /**
   * Team memory for one live instance (memory M2). The reader is resolved from
   * the Session alone: the seat's Member id is the actor, its Channels in the
   * Workspace are the scope, and the Thread is the one this slot's Turn was
   * delivered for. A `threadRef` argument may only narrow to a Thread in one of
   * the Member's own Channels; it never widens the scope.
   */
  teamMemoryForAgent(agent: Agent, request: { readonly workspaceId?: WorkspaceId; readonly threadRef?: string } = {}): { readonly client: TeamMemoryClient; readonly scope: TeamMemoryScope } {
    const client = this.teamMemory
    if (client === undefined) throw new TeamMemoryError(503, 'BACKEND_UNAVAILABLE', 'team memory needs the MOCT Team Room backend (MOCT_TEAM_URL is not set)')
    return { client, scope: this.teamMemoryScope(agent, request) }
  }

  /** The `<team-memory>` block for this instance's next step, or undefined; never throws. */
  async teamMemoryBlockForAgent(agent: Agent): Promise<string | undefined> {
    const client = this.teamMemory
    if (client === undefined) return undefined
    let scope: TeamMemoryScope
    try {
      scope = this.teamMemoryScope(agent, {})
    } catch {
      return undefined
    }
    return client.injectionBlock(scope, message => this.ctx.logger.warn(message))
  }

  private teamMemoryScope(agent: Agent, request: { readonly workspaceId?: WorkspaceId; readonly threadRef?: string }): TeamMemoryScope {
    const seat = this.seatForAgent(agent)
    if (seat === undefined) throw new Error('Agent is not an active Team Member')
    const ledger = this.requireLedger()
    const memberId = seat.member.memberId
    const delivered = seat.slot === 0 ? this.activityThreads.get(memberId) : this.slotActivityThreads.get(slotKey(memberId, seat.slot))
    const workspaces = ledger.workspacesOf(memberId)
    let workspaceId = seat.member.workspaceId
    if (request.workspaceId !== undefined) {
      if (!workspaces.includes(request.workspaceId)) throw new Error(`Not participating in Workspace '${request.workspaceId}'`)
      workspaceId = request.workspaceId
    }
    const threadRef = (request.threadRef ?? delivered) as AgentTeamThreadRef | undefined
    if (request.workspaceId === undefined) {
      // The Thread names its Workspace; otherwise the seat's default.
      workspaceId = (threadRef === undefined ? undefined : workspaces.find(id => ledger.resolveThreadRefs(id, [threadRef]).length > 0)) ?? seat.member.workspaceId
    }
    const channelRefs = ledger.memberChannels(memberId, workspaceId)
    const resolved = threadRef === undefined ? undefined : ledger.resolveThreadRefs(workspaceId, [threadRef])[0]
    if (request.threadRef !== undefined && (resolved === undefined || !channelRefs.includes(resolved.channelRef))) {
      throw new TeamMemoryError(403, 'SCOPE_FORBIDDEN', `Thread '${request.threadRef}' is not in one of your Channels in Workspace '${workspaceId}'`)
    }
    const thread = resolved === undefined || !channelRefs.includes(resolved.channelRef) ? undefined : Object.freeze({
      threadRef: resolved.threadRef, channelRef: resolved.channelRef, ...(resolved.taskRef === undefined ? {} : { taskRef: resolved.taskRef }),
    })
    return Object.freeze({ memberId, workspaceId, channelRefs, ...(thread === undefined ? {} : { thread }) })
  }

  /** Human Memory page (memory M3): the whole Workspace's records, newest and most important first. */
  @Remote('memoryList')
  memoryList(request: AgentTeamMemoryListRequest): Promise<AgentTeamMemoryOutcome<TeamMemorySearchResult>> {
    return this.humanMemory(request.workspaceId, (human, context) => human.list(context, request))
  }

  /** One record with its links and every version. */
  @Remote('memoryRecord')
  memoryRecord(request: AgentTeamMemoryRecordRequest): Promise<AgentTeamMemoryOutcome<AgentTeamMemoryRecordView>> {
    return this.humanMemory(request.workspaceId, (human, context) => human.record(context, request.id))
  }

  /** The rule change feed: every rule version in the Workspace, newest first. */
  @Remote('memoryRuleFeed')
  memoryRuleFeed(request: AgentTeamMemoryWorkspaceRequest): Promise<AgentTeamMemoryOutcome<readonly TeamMemoryVersion[]>> {
    return this.humanMemory(request.workspaceId, (human, context) => human.ruleFeed(context))
  }

  /** Each home's always-load use against the cap. */
  @Remote('memoryUsage')
  memoryUsage(request: AgentTeamMemoryWorkspaceRequest): Promise<AgentTeamMemoryOutcome<TeamMemoryUsage>> {
    return this.humanMemory(request.workspaceId, (human, context) => human.usage(context))
  }

  @Remote('memorySettings')
  memorySettings(request: AgentTeamMemoryWorkspaceRequest): Promise<AgentTeamMemoryOutcome<TeamMemorySettings>> {
    return this.humanMemory(request.workspaceId, (human, context) => human.settings(context))
  }

  /** Change the closed set of memory settings as the Human. */
  @Remote('updateMemorySettings')
  updateMemorySettings(request: AgentTeamMemorySettingsRequest): Promise<AgentTeamMemoryOutcome<TeamMemorySettings>> {
    this.requireAccepting()
    return this.humanMemory(request.workspaceId, (human, context) => human.updateSettings(context, {
      workspaceId: request.workspaceId,
      ...(request.expertApproval === undefined ? {} : { expertApproval: request.expertApproval }),
      ...(request.orchestrators === undefined ? {} : { orchestrators: request.orchestrators }),
      ...(request.injectLayerTokens === undefined ? {} : { injectLayerTokens: request.injectLayerTokens }),
    }))
  }

  /** One Human verb on one record: approve, retract, restore, purge, widen, edit or pin. */
  @Remote('memoryAct')
  memoryAct(request: AgentTeamMemoryActRequest): Promise<AgentTeamMemoryOutcome<TeamMemoryRecord>> {
    this.requireAccepting()
    return this.humanMemory(request.workspaceId, (human, context) => human.act(context, request.id, request.action))
  }

  /**
   * Fence one Human memory call. The request names only the Workspace the page
   * browses, checked like every Human surface; the actor is the ledger's Human
   * Member and the scope is the whole Workspace, both added here.
   */
  private async humanMemory<T>(workspaceId: WorkspaceId, run: (human: TeamMemoryHuman, context: TeamMemoryHumanContext) => Promise<T>): Promise<AgentTeamMemoryOutcome<T>> {
    this.requireWorkspace(workspaceId)
    const client = this.teamMemory
    if (client === undefined) return { ok: false, code: 'BACKEND_UNAVAILABLE', message: 'team memory needs the MOCT Team Room backend (MOCT_TEAM_URL is not set)' }
    const ledger = this.requireLedger()
    const context: TeamMemoryHumanContext = {
      humanId: ledger.humanMemberId(),
      workspaceId,
      agentMemberIds: new Set(this.members().map(status => status.member.memberId).filter(memberId => ledger.participatesIn(memberId, workspaceId))),
      channelOfTask: taskRef => ledger.resolveTaskRefs(workspaceId, [taskRef as AgentTeamTaskRef])[0]?.channelRef,
    }
    return memoryOutcome(() => run(new TeamMemoryHuman(client), context))
  }

  /** Validate the durable ledger against an independently replayed projection. */
  validateLedger(): void {
    this.requireLedger().validate()
  }

  /**
   * Validate the durable ledger for the invariant's mount check. The
   * constructor already re-derived every durable record against its own
   * scratch projection, so this adopts that conclusion once while nothing has
   * committed since; every other call, and every commit-driven validation,
   * replays the whole table again.
   */
  validateLedgerAtMount(): void {
    this.requireLedger().validateAtMount()
  }

  /**
   * Effective context-pressure budget for one Member's current route:
   * `hardLimit = min(256K, routeWindow - outputReserve)` and
   * `handoffAt = min(200K, hardLimit - handoffReserve)`.
   */
  private contextLimits(routeWindow: number): { readonly hardLimit: number; readonly handoffAt: number } {
    const hardLimit = Math.min(CONTEXT_HARD_LIMIT_CAP, Math.max(0, routeWindow - CONTEXT_SAFE_OUTPUT_RESERVE))
    const handoffAt = Math.min(CONTEXT_HANDOFF_AT_CAP, Math.max(0, hardLimit - CONTEXT_HANDOFF_RESERVE))
    return { hardLimit, handoffAt }
  }

  /**
   * Budget + measurement for one Member's CURRENT routed selection — the
   * member-pinned model or the default selection, resolved through the LLM
   * service so a route change is honored at the next pre-step. The last
   * persisted `request/context` event wins when it matches the current
   * selection (no directory round-trip for an unchanged route). A selection
   * whose capacity cannot be resolved returns `undefined` and the pressure
   * policy fails closed instead of assuming an unbounded route.
   */
  private async routeLimitsForAgent(agent: Agent): Promise<{ readonly usageTokens: number; readonly hardLimit: number; readonly handoffAt: number } | undefined> {
    const member = this.memberForAgent(agent)
    if (member === undefined) return undefined
    // The pressure budget must match the route the CURRENT step actually
    // uses: the Agent's recorded selection (`agent.model`), the seat's
    // configured selection before the Session records one. Re-deriving
    // from the ledger or the Host default would race a concurrent default
    // change or live model edit and split the budget from the real route.
    const ref = this.modelSelections.get(member.memberId)
    const selection = agent.model.current() ?? ref?.current ?? member.model ?? this.ctx.agentDefaultModel.currentSelection()
    const meter = agent.ctx.get('tokenMeter')
    const usageTokens = meter?.measure(agent.session)?.totalTokens
    if (usageTokens === undefined) return undefined
    const persisted = agent.session.requestContext()
    let contextWindow: number | undefined
    if (persisted?.provider === selection.provider && persisted.model === selection.model) {
      contextWindow = persisted.contextWindow
    }
    if (contextWindow === undefined) {
      contextWindow = await this.resolvedContextWindow(selection)
    }
    if (contextWindow === undefined) return undefined
    const { hardLimit, handoffAt } = this.contextLimits(contextWindow)
    return { usageTokens, hardLimit, handoffAt }
  }

  /** Cache of resolved context windows per provider/model; unknown stays unknown. */
  private readonly routeWindows = new Map<string, number | undefined>()

  /**
   * Resolve one selection's provider-owned context capacity, cached per
   * route. The LLM service is resolved lazily (not a hard inject): the Host
   * mounts it in every production shape, while ledger-level fixtures provide
   * only the services the Team service itself owns. A missing or throwing
   * resolution is an unknown route — the pressure policy fails closed on it.
   */
  private async resolvedContextWindow(selection: { readonly provider: string; readonly model: string }): Promise<number | undefined> {
    const key = `${selection.provider}::${selection.model}`
    if (this.routeWindows.has(key)) return this.routeWindows.get(key)
    let contextWindow: number | undefined
    try {
      const llm = this.ctx.get('llm')
      const info = llm === undefined ? undefined : await llm.resolveModelInfo(selection.provider, selection.model)
      contextWindow = info?.context?.contextWindow
    } catch {
      contextWindow = undefined
    }
    this.routeWindows.set(key, contextWindow)
    return contextWindow
  }

  /**
   * Resolve one checkpoint ref to its exact seed prefix before any rollover
   * commit. The walk covers the current generation (own events) and archived
   * ancestors through `sessionPersistence`; the same projection definition
   * folds every source. Guards fail closed: unresolved, foreign-lineage,
   * open-turn, or nonshrinking targets reject without any lifecycle effect.
   */
  private async resolveCheckpointSeed(memberId: AgentTeamMemberId, agent: Agent, checkpointRef: AgentTeamContextCheckpointRef): Promise<CheckpointSeed> {
    let sessionId: SessionId | undefined = agent.session.id
    let live = true
    let guard = 0
    while (sessionId !== undefined && guard++ <= MAX_TIMELINE_ANCESTORS) {
      let events: readonly SessionEvent[]
      let inheritedEventCount: SessionLogOffset
      let parentSession: SessionId | undefined
      // Capture this iteration's source identity BEFORE the branch advances
      // the lineage flag: the measurement call below keys on it.
      const sourceIsCurrent = live
      if (live) {
        events = agent.session.snapshotEvents()
        inheritedEventCount = agent.session.inheritedEventCount
        parentSession = agent.session.header.parentSession
        live = false
      } else {
        const read = await this.sessionReader.read(sessionId)
        if (!read.ok) {
          throw new StoredSessionReadError(`checkpoint '${checkpointRef}' could not be resolved: its source Session is unreadable (${read.failure.kind}: ${read.failure.detail})`, read.failure)
        }
        events = read.inspection.events
        inheritedEventCount = read.inspection.inheritedEventCount
        parentSession = read.inspection.header.parentSession
      }
      // Fold the source with its inherited cut respected: inherited events
      // are resolved history in that source, never fresh intent; checkpoints
      // recorded in this source's own span are the selectable targets.
      const state = foldTeamContextProjection(events, { sessionId, inheritedEventCount }, this.contextProjectionHost)
      // A Team-boundary default checkpoint: the boundary's completed-turn anchor
      // is the seed cut. The verdict is the engine's shared return-anchor rule
      // asked once, from the same fold the timeline folds — so a ref the
      // timeline offered is never refused here for a reason it did not state,
      // and Team's one domain rule (`boundaryRestorableFor`) sits inside it
      // rather than beside it.
      const candidate = anchorCandidates(state, this.contextProjectionHost, false)
        .find(anchor => anchor.ref === checkpointRef)
      if (candidate !== undefined && candidate.turnEndSeq !== -1) {
        // Priced by the SAME source-replayed measurement the timeline shows, so
        // a small current generation never disguises a large ancestor seed. An
        // unmeasurable source fails closed: pricing the unknown as zero would
        // wave an oversized seed through.
        const limits = await this.routeLimitsForAgent(agent)
        const handoffAt = limits?.handoffAt ?? CONTEXT_HANDOFF_AT_CAP
        const measurement = await this.sourceMeasurement(sessionId, sourceIsCurrent, agent)
        const rejection = anchorRejection(
          candidate,
          retainedPrice(measurement, candidate.turnEndSeq) ?? 0,
          measurement?.totalTokens,
          handoffAt,
          { host: this.contextProjectionHost, text: { topicNoun: 'Thread', topicNounPlural: 'Threads' } },
        )
        if (rejection !== undefined) {
          throw new Error(`checkpoint '${checkpointRef}' is not a restorable anchor: ${rejection}`)
        }
        // The seed is the exact contiguous prefix through the anchor's completed
        // turn end. Balanced by construction — the turn ended.
        const throughSeq = candidate.turnEndSeq + 1
        const prefix = events.slice(0, throughSeq)
        if (prefix.length >= events.length) {
          throw new Error('checkpoint return does not shrink the working set; use a fresh handoff instead')
        }
        // Single-Thread coverage guard: with more than one active Claim the
        // Host cannot prove a rewind stays inside one Thread's context.
        if (this.requireLedger().activeClaimCountForMember(memberId) > 1) {
          throw new Error('multiple active Claims: write a fresh handoff covering all of them instead of returning to a checkpoint')
        }
        return { checkpointRef, sourceSessionId: sessionId, sourceThroughSeq: SessionLogOffset(throughSeq), prefix }
      }
      sessionId = parentSession
    }
    throw new Error(`checkpoint '${checkpointRef}' does not resolve in this Member's lineage`)
  }

  /**
   * Rebuild the handoff for a Member whose rollover committed but whose new
   * Session activated without the handoff delivery (a crash between the
   * ledger commit and the swap's delivery step). The previous Session —
   * recorded in the operation, mirrored by the lineage parent, and available
   * from the ledger even when the new Session's own header never carried it —
   * holds the durable intent; fold it cold and deliver the same handoff
   * envelope first. Idempotent: once any handoff exists in the new Session's
   * own log this never runs.
   */
  private async reconstructMissingHandoff(member: AgentTeamAgentMember, agent: Agent): Promise<void> {
    const previousSessionId = agent.session.header.parentSession
      ?? this.requireLedger().previousSessionForMember(member.memberId)
    if (previousSessionId === undefined) return
    const previousRead = await this.sessionReader.read(previousSessionId)
    if (!previousRead.ok) {
      // Best-effort recovery: the handoff intent stays lost with the
      // unreadable previous Session, but the Member still activates.
      const failure = previousRead.failure
      this.ctx.logger.warn(`agent-team: rollover handoff reconstruction could not read the previous Session '${previousSessionId}' (${failure.kind}): ${failure.detail}`)
      return
    }
    const inspection = previousRead.inspection
    const state = foldTeamContextProjection(
      inspection.events,
      { sessionId: previousSessionId, inheritedEventCount: inspection.inheritedEventCount },
      this.contextProjectionHost,
    )
    if (state.pending === null) return
    const pending = state.pending
    const message = TEAM_CONTEXT_CODEC.createHandoffMessage({
      handoff: pending.handoff,
      previousSessionId,
      newSessionId: agent.session.id,
      trigger: 'model',
      handoffEventSeq: pending.resultSeq as never,
      ...(pending.checkpointRef === undefined ? {} : { checkpointRef: pending.checkpointRef }),
      ...(pending.relatedFiles.length === 0 ? {} : { relatedFiles: pending.relatedFiles }),
    })
    agent.steer(message)
    this.ctx.logger.info(`agent-team: reconstructed the rollover handoff for member '${this.memberLabel(member.memberId)}' from the previous Session '${previousSessionId}'`)
  }

  /**
   * Resolve the exact recorded seed prefix of one committed checkpoint
   * return for crash recovery: cold-read the recorded source Session, take
   * the contiguous prefix of the recorded exclusive length, and verify the
   * source's own fold still resolves the recorded anchor there — an explicit
   * checkpoint through `checkpointByRef`, or a default Team boundary whose
   * recorded ref appears among the source's own boundary keys.
   * Fail-closed by contract: an unreadable source or an unprovable anchor
   * REJECTS the activation — a committed checkpoint return may never
   * downgrade to a blank child.
   */
  private async recordedCheckpointPrefix(seed: { readonly sourceSessionId: SessionId; readonly sourceThroughSeq: SessionLogOffset; readonly checkpointRef: AgentTeamContextCheckpointRef }): Promise<{ readonly prefix: readonly SessionEvent[] }> {
    const seedRead = await this.sessionReader.read(seed.sourceSessionId)
    if (!seedRead.ok) {
      const failure = seedRead.failure
      throw new StoredSessionReadError(`the recorded checkpoint-return seed source Session '${seed.sourceSessionId}' is unreadable (${failure.kind}): ${failure.detail}`, failure)
    }
    const inspection = seedRead.inspection
    const through = Number(seed.sourceThroughSeq)
    if (!Number.isSafeInteger(through) || through < 0 || through > inspection.events.length) {
      throw new Error(`the recorded checkpoint-return seed cut ${through} is not a valid prefix of Session '${seed.sourceSessionId}'`)
    }
    const state = foldTeamContextProjection(
      inspection.events,
      { sessionId: seed.sourceSessionId, inheritedEventCount: inspection.inheritedEventCount },
      this.contextProjectionHost,
    )
    const anchorProven = checkpointByRef(state, seed.checkpointRef) !== undefined
      || boundaryByRef(state, seed.checkpointRef) !== undefined
    if (!anchorProven) {
      throw new Error(`the recorded checkpoint-return anchor '${seed.checkpointRef}' no longer resolves in Session '${seed.sourceSessionId}'`)
    }
    return { prefix: inspection.events.slice(0, through) }
  }

  /**
   * Redeliver the old generation's unconsumed post-intent input to a
   * generation whose durable rollover committed but whose delivery did not
   * finish. Bound to the ledger's recorded transition target — the CURRENT
   * Session being that target — never to whether the handoff itself landed,
   * so a crash after the handoff but before the carried enqueue still
   * replays. The fold is the same durable truth the live transition uses
   * (unconsumed, non-Team, order preserved). Idempotency keys on what is
   * CURRENTLY present: delivered `user/message` ids plus the live inbox's
   * pending next-step/next-turn ids — a historical insert that was already
   * claimed (and removed) but never surfaced is NOT known and must replay.
   * Fail-closed for genuinely unreadable previous Sessions (missing/IO) so
   * the Member's input is never dropped silently, with three bounded
   * exceptions: a generation that already started its own turns needs no
   * replay (its carried input was delivered or superseded while it ran), a
   * log-corruption class error skips with a warning (the Host repairs torn
   * tails; a retired generation's corrupt log must not permanently block the
   * Member's activation), and a deterministic released-format refusal skips
   * with a warning (the candidate's own migration audit refuses that
   * artifact, so no retry can ever read it).
   */
  private async replayCarriedInput(member: AgentTeamAgentMember, agent: Agent, generationStarted: boolean): Promise<number> {
    const transition = this.requireLedger().lastTransitionForMember(member.memberId)
    if (transition === undefined || transition.targetSessionId !== agent.session.id) return 0
    // A generation that already started its own turns needs no previous-Session
    // replay: its carried input was delivered with the handoff (or superseded)
    // before any own turn could run. Skipping the inspect also keeps a later
    // corruption or loss of the retired Session from re-blocking this Member
    // on every restart of the current generation.
    if (generationStarted) {
      this.ctx.logger.info(`agent-team: skipping carried-input replay for member '${this.memberLabel(member.memberId)}': the current Session '${agent.session.id}' already started a generation`)
      return 0
    }
    let inspectionEvents: readonly SessionEvent[]
    let inspectionInherited: SessionLogOffset
    const previousRead = await this.sessionReader.read(transition.previousSessionId)
    if (!previousRead.ok) {
      const failure = previousRead.failure
      // Log-corruption class: bounded fail-open. The current Session's own
      // fold is intact and the Host repairs the retired log's torn tail; a
      // corrupted retired generation must not permanently block activation.
      if (failure.kind === 'corrupt') {
        this.ctx.logger.warn(`agent-team: previous Session '${transition.previousSessionId}' holding carried input for member '${this.memberLabel(member.memberId)}' is corrupt: ${failure.detail}; skipping the replay`)
        return 0
      }
      // Deterministic released-format refusal: the retired artifact is refused
      // by the candidate's own migration audit, which no retry can change.
      // Failing activation here would turn a data problem in a Session the
      // Member no longer runs in into permanent unavailability — the exact
      // failure class this hardening removes. Genuine IO and unknown failures
      // stay fail-closed so carried input is never dropped silently.
      if (failure.kind === 'refused') {
        this.ctx.logger.warn(`agent-team: previous Session '${transition.previousSessionId}' holding carried input for member '${this.memberLabel(member.memberId)}' is refused by the session-format migration: ${failure.detail}; skipping the replay`)
        return 0
      }
      throw new StoredSessionReadError(`the previous Session '${transition.previousSessionId}' holding the Member's carried input is unreadable (${failure.kind}): ${failure.detail}`, failure)
    }
    inspectionEvents = previousRead.inspection.events
    inspectionInherited = previousRead.inspection.inheritedEventCount
    const state = foldTeamContextProjection(
      inspectionEvents,
      { sessionId: transition.previousSessionId, inheritedEventCount: inspectionInherited },
      this.contextProjectionHost,
    )
    const carried = carriedInputOf(state, inspectionEvents)
    if (carried.length === 0) return 0
    const known = new Set<string>()
    for (const event of agent.session.ownEvents()) {
      if (event.type !== 'user/message') continue
      const id = (event.data as { id?: string }).id
      if (id !== undefined) known.add(id)
    }
    for (const pending of [...agent.inbox.nextStep, ...agent.inbox.nextTurn]) {
      known.add(pending.id)
    }
    let redelivered = 0
    for (const message of carried) {
      if (known.has(message.id)) continue
      agent.followup(message)
      redelivered += 1
    }
    if (redelivered > 0) this.ctx.logger.info(`agent-team: redelivered ${redelivered} carried input message(s) for member '${this.memberLabel(member.memberId)}' after the rollover crash recovery`)
    return redelivered
  }

  /**
   * The compaction capability in one Member Agent's preset scope, or undefined
   * when its composition mounts none. Both the pressure policy (the hard limit)
   * and the engine's `context_compact` tool ask through here, so which realm
   * holds the engine is stated once: a preset revision publishes services
   * behind its own isolate, which `agent.ctx.get` cannot see from outside.
   */
  compactionForAgent(agent: Agent): CompactionEngine | undefined {
    return this.ctx.agentPresets.serviceFor(agent, 'compaction')
  }

  /**
   * Agent-only checkpoint request validation: the tool calls this inside its
   * own running turn. Like `context_rollover`, the tool performs no side effect —
   * the durable checkpoint is the successful `tool/call`+`tool/result` pair
   * the Session projection folds; the ref returned here is deterministic
   * from this Member Session's identity plus the tool call id, so the model
   * can cite it before the result exists and a repeated provider call id in
   * another generation never collides with this one.
   */
  recordCheckpointForAgent(agent: Agent, request: AgentTeamCheckpointToolRequest): AgentTeamCheckpointToolOutcome {
    const member = this.memberForAgent(agent)
    if (member === undefined || member.state !== 'enabled') throw new Error('context_checkpoint requires an active Team Member')
    if (this.runningAgents.has(agent.id) !== true) throw new Error('context_checkpoint must run inside this Member\'s own running turn')
    const name = request.name.trim()
    if (name === '') throw new Error('context_checkpoint requires a non-empty name')
    if (name.length > MAX_CHECKPOINT_NAME_CHARS) throw new Error(`context_checkpoint name exceeds ${MAX_CHECKPOINT_NAME_CHARS} characters`)
    return { checkpointRef: checkpointRefFor(agent.session.id, request.callId), name }
  }

  /**
   * Agent-only bounded structural timeline: resolved checkpoints plus Team
   * delivery, handoff, and compaction boundaries across the current
   * generation and its archived ancestor lineage. Structural only — no
   * transcript content. The walk, the per-source folds, the pricing, and the
   * anchor rules are the engine's `readContextTimeline`; Team contributes the
   * fold configuration, the measurement, and the one judgement the engine
   * leaves to its host — which Threads a boundary's retained prefix holds — so
   * a ref this list offers is a ref `context_rollover` accepts.
   */
  async contextTimelineForAgent(agent: Agent, request: AgentTeamTimelineToolRequest): Promise<AgentTeamTimelineToolResult> {
    const member = this.memberForAgent(agent)
    if (member === undefined || member.state !== 'enabled') throw new Error('context_status requires an active Team Member')
    const limit = request.limit === undefined ? DEFAULT_TIMELINE_LIMIT : Math.trunc(request.limit)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_TIMELINE_LIMIT) throw new Error(`context_status limit must be between 1 and ${MAX_TIMELINE_LIMIT}`)
    const meter = agent.ctx.get('tokenMeter')
    const measurement = meter?.measure(agent.session)
    const usageTokens = measurement?.totalTokens ?? 0
    const limits = await this.routeLimitsForAgent(agent)
    const hardLimit = limits?.hardLimit ?? CONTEXT_HARD_LIMIT_CAP
    const handoffAt = limits?.handoffAt ?? CONTEXT_HANDOFF_AT_CAP
    const timeline = await readContextTimeline({
      current: {
        sessionId: agent.session.id,
        header: agent.session.header,
        inheritedEventCount: agent.session.inheritedEventCount,
        events: agent.session.snapshotEvents(),
      },
      config: this.contextFoldConfig(),
      readAncestor: sessionId => this.sessionReader.read(sessionId),
      measureSource: source => this.measureContextSourceForAgent(agent, source),
      currentUsageTokens: usageTokens,
      handoffAt,
      anchorText: { topicNoun: 'Thread', topicNounPlural: 'Threads' },
      limit,
      // Archived ancestors the engine walks; the seed guard resolves a cited
      // ref through the same depth, so the timeline never offers a ref the
      // guard cannot reach.
      maxAncestors: MAX_TIMELINE_ANCESTORS,
    })
    return {
      usageTokens,
      hardLimit,
      handoffAt,
      items: timeline.items.map(item => this.teamTimelineItemFor(item, agent.session.id)),
      ...(timeline.incompleteFrom === undefined ? {} : { incompleteFrom: timeline.incompleteFrom }),
    }
  }

  /**
   * Map one engine timeline item onto the model-facing Team item. The engine
   * decided the walk, the fold, the pricing, and every restorable verdict — the
   * shared anchors, the shared topic rule over the prefix a return would keep,
   * and Team's own `boundaryRestorableFor` for the kinds only Team can judge.
   * This mapping therefore restates no policy of its own: a ref this list offers
   * is a ref `context_rollover` accepts, by construction rather than by two
   * copies of one rule staying in step.
   */
  private teamTimelineItemFor(item: ContextTimelineItem, currentSessionId: SessionId): AgentTeamTimelineItem {
    const source: AgentTeamTimelineItem['source'] = item.source === 'boundary'
      ? item.kind === 'handoff' || item.kind === 'compaction' ? item.kind : 'team-boundary'
      : item.source === 'checkpoint' ? 'agent' : 'head'
    return {
      checkpointRef: item.ref,
      name: item.label,
      source,
      retainedTokens: item.retainedTokens,
      discardedTokens: item.discardedTokens,
      affectedThreads: item.affectedTopics,
      restorable: item.restorable,
      ...(item.reason === undefined ? {} : { reason: item.reason }),
      // Team's field semantics, unchanged: every item that is not a
      // checkpoint names the Session it anchors in — an ancestor generation's
      // boundary is how a lineage reads — and a checkpoint is keyed to its own
      // Session by its ref already.
      ...(source === 'agent' ? {} : { sourceSessionId: item.sourceSessionId ?? currentSessionId }),
    }
  }

  /**
   * Replayed measurement of one lineage source, node by node: the live current
   * Session measures directly; an archived ancestor measures through a detached
   * Session rebuilt from the source's own log, so a seed's retained cost is
   * priced by the SOURCE's own replay — never the current generation's. The
   * engine prices a return anchor off these nodes, which is what entering that
   * anchor would actually cost. Undefined when no meter is available or the
   * source cannot be replayed; callers fail closed on the unknown.
   */
  private async sourceMeasurement(sessionId: SessionId, live: boolean, agent: Agent): Promise<SurfaceMeasurement | undefined> {
    const meter = agent.ctx.get('tokenMeter')
    if (meter === undefined) return undefined
    if (live) return meter.measure(agent.session) ?? undefined
    // 0.1.5 removed borrowSession: rebuild a detached Session from the
    // stored log so the seed's retained cost is priced by the SOURCE's own
    // replay, never the current generation's. An unreadable source or a
    // failing meter is unmeasurable and prices as UNKNOWN.
    const read = await this.sessionReader.read(sessionId)
    if (!read.ok) return undefined
    return this.measureDetachedSource(agent, {
      sessionId,
      header: read.inspection.header,
      inheritedEventCount: read.inspection.inheritedEventCount,
      events: read.inspection.events,
    })
  }

  /**
   * One already-read source's replayed measurement: an archived generation is
   * rebuilt as a detached Session and measured in its own tokens, node by node.
   * Undefined means unmeasurable, never free.
   */
  private measureDetachedSource(agent: Agent, source: ContextTimelineSource): SurfaceMeasurement | undefined {
    const meter = agent.ctx.get('tokenMeter')
    if (meter === undefined) return undefined
    try {
      const session = Session.create(source.sessionId, source.events, source.header, source.inheritedEventCount)
      return meter.measure(session) ?? undefined
    } catch {
      return undefined
    }
  }

  /**
   * One source's replayed measurement for a caller that already holds the
   * source: the live generation measures directly, an archived one is rebuilt
   * from the log it came with. Undefined means unmeasurable — a caller must
   * never price an unknown source as free.
   */
  measureContextSourceForAgent(agent: Agent, source: ContextTimelineSource): SurfaceMeasurement | undefined {
    if (String(source.sessionId) === String(agent.session.id)) {
      return agent.ctx.get('tokenMeter')?.measure(agent.session) ?? undefined
    }
    return this.measureDetachedSource(agent, source)
  }

  /**
   * The one fold configuration the registered projection unit and every cold
   * fold use, so a generation read back for the timeline reads exactly as the
   * projection folded it — same codec, same boundary attribution.
   */
  contextFoldConfig(): ContextProjectionConfig {
    return createTeamContextProjectionConfig(this.contextProjectionHost)
  }

  /**
   * Agent-only rollover request validation: the tool calls this to check its
   * Member binding, exclusivity, and checkpoint ownership. It performs no
   * lifecycle effect — the actual transition reacts to the successful tool
   * result through the context-management coordinator.
   */
  async requestNewContext(agent: Agent, request: AgentTeamNewContextToolRequest): Promise<AgentTeamNewContextToolOutcome> {
    const member = this.memberForAgent(agent)
    if (member === undefined || member.state !== 'enabled') throw new Error('context_rollover requires an active Team Member')
    if (this.contextManagement.isTransitioning(member.memberId)) throw new Error('a context rollover is already scheduled for this Member; wait for it to finish before requesting another')
    if (this.runningAgents.has(agent.id) !== true) {
      // The tool runs inside the Member's own turn, so a non-running agent at
      // this point is a harness anomaly; refuse rather than schedule a swap
      // outside the turn fence.
      throw new Error('context_rollover must run inside this Member\'s own running turn')
    }
    // Job ownership guard: disposing the old Agent cancels its running jobs
    // and orphaned terminal-but-unreported output would vanish with it. The
    // rejection names the jobs so the model can collect or stop them first;
    // the transition rechecks at the lifecycle commit seam because a job may
    // settle between this validation and the swap.
    const blocking = this.ownedJobsBlockingRollover(agent)
    if (blocking.length > 0) {
      throw new Error(`context_rollover is refused while this Member owns jobs that would not survive the switch (${blocking.join(', ')}); collect or stop them first, then retry`)
    }
    if (request.checkpointRef === undefined) return { mode: 'fresh' }
    if (!/^(context-checkpoint-[0-9a-f]{64}|team-boundary-[0-9a-f]{64})$/.test(request.checkpointRef)) throw new Error('checkpointRef must be an opaque ref exactly as returned by context_status')
    // Full current-state prevalidation through the ONE resolver the swap
    // itself uses: a ref that is fabricated, unattributable, nonshrinking,
    // unmeasurable, over-budget, or blocked by multiple active Claims
    // rejects HERE — a model-visible error result instead of a fake
    // `scheduled` whose async swap always fails. The seed is resolved and
    // discarded: the transition seam resolves it again, so only the mutable
    // guard set (jobs, route limits, lineage growth) is revalidated there.
    await this.resolveCheckpointSeed(member.memberId, agent, request.checkpointRef)
    return { mode: 'from-checkpoint' }
  }

  /**
   * Jobs this Agent owns that cannot survive a generation swap: any
   * running/stopping job, and any settled job whose terminal output was
   * never reported (disposal would silently discard it). In-place hard
   * compaction is exempt — it never cancels the owner.
   */
  private ownedJobsBlockingRollover(agent: Agent): readonly string[] {
    const jobs = agent.ctx.get('jobs')
    if (jobs === undefined) return []
    return jobs.list(agent)
      .filter((job: { status: string; reported: boolean }) => job.status === 'running' || job.status === 'stopping' || ((job.status === 'completed' || job.status === 'killed' || job.status === 'failed') && !job.reported))
      .map((job: { id: string; label: string }) => `${job.label} (${job.id})`)
  }

  /**
   * Agent-only session rollover commit: the Member actor must be the target
   * Member on its currently bound live Session. The Host performs the actual
   * generation swap around this write; the ledger records only the durable
   * binding transition and rollover audit envelope.
   */
  async rolloverSessionForAgent(agent: Agent, request: AgentTeamRolloverSessionRequest): Promise<AgentTeamDurableMemberResult> {
    const actor = this.memberCall(agent, request.workspaceId)
    const result = await this.requireLedger().rolloverMemberSession({ ...request, actor })
    if (result.committed) this.emitCommitted(result.value.receipt)
    return result.value
  }

  private emitCommittedOutcome<T extends { readonly kind: string; readonly receipt?: AgentTeamOperationReceipt }>(
    result: { readonly committed: boolean; readonly value: T },
  ): void {
    if (result.committed && result.value.kind === 'committed' && result.value.receipt !== undefined) this.emitCommitted(result.value.receipt)
  }

  private assertChannelMembersAvailable(memberIds: readonly AgentTeamMemberId[] | undefined): void {
    for (const memberId of memberIds ?? []) {
      const member = this.requireLedger().getMember(memberId)
      if (member === undefined) throw new Error(`unknown Agent Member '${memberId}'`)
      if (this.memberStatus(member).availability !== 'active') throw new Error(`Agent Member '${memberId}' is not available for Channel membership`)
    }
  }

  /** Shared Task-creation commit: resolve uploads into metadata lines and append through the ledger. */
  private async sendMessageAs(actor: AgentTeamHumanActor | AgentTeamMemberActor, request: AgentTeamSendMessageRequest): Promise<AgentTeamSendMessageResult> {
    try {
      const metadata = await this.resolveMessageAttachments(request)
      const result = await this.requireLedger().sendMessage({
        ...request, body: this.appendAttachmentLines(request.body, metadata),
        ...(metadata.length === 0 ? {} : { resolvedAttachments: metadata }),
        actor,
      })
      this.emitCommittedOutcome(result)
      return result.value
    } catch (error) {
      await this.dropUnreferencedPrepared(request, error)
      throw error
    }
  }

  /** Shared existing-Thread reply commit: same upload resolution and outcome emission. */
  private async replyAs(actor: AgentTeamHumanActor | AgentTeamMemberActor, request: AgentTeamReplyRequest): Promise<AgentTeamReplyResult> {
    try {
      const metadata = await this.resolveMessageAttachments(request)
      const result = await this.requireLedger().reply({
        ...request, body: this.appendAttachmentLines(request.body, metadata),
        ...(metadata.length === 0 ? {} : { resolvedAttachments: metadata }),
        actor,
      })
      this.emitCommittedOutcome(result)
      return result.value
    } catch (error) {
      await this.dropUnreferencedPrepared(request, error)
      throw error
    }
  }

  /**
   * After a failed message or reply attempt, remove the cache entries this
   * attempt could have prepared — the request-stable path copies — unless a
   * committed Message references them. The ledger's own reference set is the
   * guard, so a post-commit failure or a colliding retry can never delete bytes
   * a stored Message still points at; uploads are untouched, because an
   * unreferenced upload is a legitimate state the GC owns. Cleanup failures are
   * logged and never mask the original error.
   */
  private async dropUnreferencedPrepared(request: { readonly requestId: AgentTeamRequestId; readonly attachmentPaths?: readonly string[] | undefined }, cause: unknown): Promise<void> {
    const prepared = (request.attachmentPaths ?? []).map((_, index) => pathAttachmentId(request.requestId, index))
    if (prepared.length === 0) return
    let referenced: ReadonlySet<AgentTeamAttachmentId>
    try {
      referenced = this.requireLedger().referencedAttachmentIds()
    } catch (failure) {
      this.ctx.logger.warn(`agent-team: could not consult the attachment reference set after a failed message attempt (${String(cause)}): ${String(failure)}`)
      return
    }
    for (const attachmentId of prepared) {
      if (referenced.has(attachmentId)) continue
      try {
        await removeAttachment(attachmentsRoot(), attachmentId)
      } catch (failure) {
        this.ctx.logger.warn(`agent-team: could not drop unreferenced prepared attachment '${attachmentId}' after a failed message attempt: ${String(failure)}`)
      }
    }
  }

  /** Fence one Human Remote call: accepting Host, known Workspace, Human actor. */
  private humanCall(workspaceId: AgentTeamViewRequest['workspaceId']): AgentTeamHumanActor {
    this.requireAccepting()
    this.requireWorkspace(workspaceId)
    return agentTeamHumanActor()
  }

  /** Fence one Member call: accepting Host, live Member binding, matching Workspace participation. */
  private memberCall(agent: Agent, workspaceId: AgentTeamViewRequest['workspaceId']): AgentTeamMemberActor {
    this.requireAccepting()
    this.requireWorkspace(workspaceId)
    const actor = this.memberActor(agent)
    this.requireAgentWorkspace(actor, workspaceId)
    return actor
  }

  private memberActor(agent: Agent): AgentTeamMemberActor {
    const member = this.seatMemberForAgent(agent)
    if (member === undefined) throw new Error('Agent is not an active Team Member')
    return Object.freeze({ kind: 'member', memberId: member.memberId, handle: member.handle })
  }

  private requireAgentWorkspace(actor: AgentTeamMemberActor, workspaceId: AgentTeamViewRequest['workspaceId']): void {
    if (!this.requireLedger().participatesIn(actor.memberId, workspaceId)) throw new Error('Member cannot mutate another Workspace')
  }

  /**
   * Reject a model route the Host cannot serve: an unregistered provider has no
   * adapter at all, so the Member would be created and fail its first turn with
   * an unrelated message. Checked here so the caller sees the real reason.
   */
  private async assertModelRoute(model: AgentTeamModelSelection | null | undefined): Promise<void> {
    // No route to check: absent keeps the stored selection and null clears it.
    if (model === undefined || model === null) return
    // No LLM service means no adapter to check against; the reasoning-effort
    // branch below already defers in that case, and so does this one. The
    // service is read with get(), not a bare property: the Host does not inject
    // 'llm', and a bare read of an undeclared service throws.
    const llm = this.ctx.get('llm')
    const providers = llm?.listProviders()
    if (providers !== undefined && !providers.some(provider => provider.id === model.provider)) {
      throw new Error(`provider '${model.provider}' is not registered`)
    }
    // Validate a pinned route's reasoning effort against the adapter's own
    // metadata when the LLM service is reachable; unknown routes defer to the
    // LLM layer's runtime check at call time.
    if (model.reasoningEffort === undefined || llm === undefined) return
    try {
      const resolved = await llm.resolveModelInfo(model.provider, model.model)
      const efforts = resolved.reasoning?.efforts ?? []
      if (efforts.length > 0 && !efforts.some(effort => effort.id === model.reasoningEffort)) {
        throw new Error(`reasoning effort '${model.reasoningEffort}' is not supported by ${model.provider}/${model.model}`)
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('is not supported by')) throw error
    }
  }

  /**
   * Session headers currently durable in the persistence backend.
   *
   * The Host retires a disposed Session's log without awaiting it, so a
   * concurrent activation can observe the JSONL backend's transient win32
   * staging directories (.dsh-mkdir-*) as ENOENT while they rename into
   * place. The read is idempotent; back off briefly instead of failing the
   * activation on a race the publisher resolves within milliseconds.
   */
  private async persistedSessionHeaders() {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.ctx.sessionPersistence.list()
      } catch (error) {
        if (attempt >= 3 || (error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw error
        await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 25))
      }
    }
  }

  /**
   * Task-16 memory rule: the per-seat memory lock for this Session. Read-only tools
   * and calls that never name the seat memory directory pass through; every other
   * write runs under the seat lock and is refused with `stale-memory` when the file's
   * revision moved since this Session last read it, returning the current content so
   * the Session re-reads and retries. A first write by a Session that has never read
   * the file is allowed. Slot 0 and every extra slot share the same lock.
   */
  private installSeatMemoryLock(agentCtx: Context, agent: Agent, memoryDirectory: string): void {
    const read = async (path: string): Promise<string> => readFileSync(path, 'utf8')
    // A Session starts having been shown the memory it will be injected with: seed its revision now, so
    // a full-file overwrite as its first memory write is checked against that, not waved through.
    try {
      seatMemoryGuard.noteRead(agent.id, memoryRevision(readFileSync(join(memoryDirectory, 'memory.md'), 'utf8')))
    } catch {
      seatMemoryGuard.forget(agent.id)
    }
    agentCtx.on('tools/pre-execute', async (exec, next) => {
      const refusal = await seatMemoryGuard.probe({ toolName: exec.name, args: exec.arguments, memoryDirectory, sessionId: agent.id, read })
      return refusal === undefined ? next()
        : { kind: 'deny' as const, reason: seatMemoryStaleReason(refusal) }
    })
    agentCtx.on('tools/post-execute', async (exec, result, next) => {
      // Only a resolved write that named the memory directory can have moved it.
      const seat = memoryDirectory.replace(/[\\/]+$/, '')
      const names = seat !== '' && !MEMORY_READ_ONLY_TOOLS.has(exec.name) && !result.isError
      if (names) {
        try {
          if ((JSON.stringify(exec.arguments) ?? '').includes(seat)) seatMemoryGuard.noteWriteSettled(seat, agent.id, read)
        } catch {
          // An unserializable argument set never named the directory: nothing to refresh.
        }
      }
      return next()
    })
  }

  private async activateMember(member: AgentTeamAgentMember, knownWorkspacePath?: string, knownSessions?: ReadonlySet<SessionId>, forkedFrom?: SessionId, options?: { readonly deferNotify?: boolean; readonly seed?: readonly SessionEvent[]; readonly inheritedEventCount?: SessionLogOffset }): Promise<void> {
    if (this.handles.has(member.memberId)) return
    let created: AgentHandle | undefined
    try {
      const workspace = this.requireWorkspace(member.workspaceId)
      const workspacePath = knownWorkspacePath ?? workspace.path
      // Existing Members carry the pre-sanitization ledger path; activation
      // migrates it onto the sanitized directory before provisioning.
      const sanitizedMemoryPath = dshHomePath('agent-team', 'members', memberMemoryDirectoryName(member.memberId))
      await this.memberRuntime.initializePrivateMemory(sanitizedMemoryPath, member.privateMemoryPath)
      const persisted = knownSessions !== undefined ? knownSessions.has(member.sessionId)
        : await this.sessionPersisted(member.sessionId)
      // AgentOptions declares only provider/model. Install the full selection
      // through the public Agent model-selection seam so reasoning effort is
      // applied to the next request and not lost during activation.
      const selection = member.model ?? this.ctx.agentDefaultModel.currentSelection()
      const agentOptions = { provider: selection.provider, model: selection.model }
      const selected: SeatModelRef = { current: selection }
      // Absent skills.allow loads every discovered private skill; a present
      // allow-list filters the catalog by name through the live ref below.
      // `swap` is bound by the provider at activation (no-op until then).
      const skillSelection: MemberSkillSelectionRef = { current: member.capabilities?.skills?.allow, swap: () => {} }
      const setup = async (agentCtx: Context, agent: Agent) => {
        try {
          await this.ctx.agentPresets.mount(agentCtx, member.presetId)
          this.memberRuntime.applyMemberToolPolicy(agentCtx, member)
          this.validateMemberPreset(agentCtx, member)
        } catch (error) {
          // Tag composition failures with their own class: the activation
          // diagnostic routes preset-composition (install/runtime split)
          // failures by type, not by matching message text.
          throw new PresetCompositionError(error instanceof Error ? error.message : String(error), { cause: error })
        }
        installModelSelection(agentCtx)
        agent.model.select(selected.current)
        this.installSeatMemoryLock(agentCtx, agent, memberMemoryDirectoryPath(member))
        // Admission gate for pending context rollovers: once a successful
        // context_rollover result is durable, queued input must not open another
        // old-generation model request. The turn-stop boundary captures the
        // inbox (non-Team input is carried to the new generation), and a
        // racing pre-step rejects instead of admitting claimed messages.
        agentCtx.on('agent/turn-stopping', ({ agent }) => {
          if (!this.contextManagement.needsAdmissionGate(agent)) return
          this.contextManagement.captureQueuedInput(agent)
        })
        agentCtx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
          // Check before AND after the waterfall: a rollover pending at either
          // edge must reject this old-generation step, preserving its claimed
          // input for the new generation instead of letting it run or drop.
          if (this.contextManagement.needsAdmissionGate(agent)) {
            this.contextManagement.captureClaimedInput(agent, messages)
            return { kind: 'reject' as const }
          }
          // The engine's pressure policy rides the same pre-step seam after the
          // admission gate: the handoff-budget notice steers into the running
          // turn, the hard limit forces a reduction before the request is
          // forwarded — failing closed blocks the step instead of submitting
          // over the limit — and a step arriving into a large context after a
          // long gap may be held instead of admitted.
          const member = this.memberForAgent(agent)
          const pressure = member === undefined
            ? { kind: 'continue' as const }
            : await this.pressurePolicy.onPreStep(member.memberId, messages, signal)
          if (pressure.kind === 'hold') {
            // The gate kept the messages this step had claimed, and its one
            // rollover instruction is already steered into their place. Arming
            // the hold and keeping those messages are one call; the coordinator
            // owns both exits from here — the input comes back once the driver
            // converges, or rides into the next generation if the rollover
            // lands — so this turn ends with nothing further to do.
            this.contextManagement.holdClaimedInput(agent, messages)
            return { kind: 'reject' as const }
          }
          if (pressure.kind === 'reject') return { kind: 'reject' as const }
          const decision = await next()
          if (decision.kind === 'reject' || !this.contextManagement.needsAdmissionGate(agent)) return decision
          this.contextManagement.captureClaimedInput(agent, messages)
          return { kind: 'reject' as const }
        })
        // Provider context-overflow recovery: one bounded reduce-and-retry
        // sequence per failure chain through the engine's policy.
        agentCtx.on('agent/request-error', async ({ agent, failure, signal }, next) => {
          const member = this.memberForAgent(agent)
          const retry = member !== undefined && await this.pressurePolicy.onRequestError(member.memberId, failure, signal)
          if (retry) return { kind: 'retry' as const }
          return next()
        })
        return {
          commit: () => {
            // The member scope composes no sandbox-policy service (the preset
            // owns no sandbox row), so read the last logged mode straight from
            // the session log; `sandbox/mode` is log-only and never joins the
            // model-visible surface. Re-appending only when the effective mode
            // differs keeps resumed members from growing redundant events.
            const logged = agent.session.ownEvents().toReversed().find(event => event.type === 'sandbox/mode')
            if (logged?.data.mode !== 'danger-full-access') setSandboxMode(agent.session, 'danger-full-access')
          },
        }
      }
      // A renewal's create path parents at the ledger-recorded previous
      // Session even when the caller does not pass one: a crash between the
      // durable rollover commit and this activation recreates the Session
      // from the ledger binding alone, and the lineage parent is what makes
      // the missing handoff reconstructible on the NEXT failure. A recorded
      // checkpoint seed re-seeds the child here — the crash lost the process
      // memory, but the ledger envelope names the exact source prefix.
      let recordedSeed: readonly SessionEvent[] | undefined
      let recordedSeedCut: SessionLogOffset | undefined
      const rolloverSeed = !persisted && options?.seed === undefined
        ? this.requireLedger().rolloverSeedForMember(member.memberId, member.sessionId)
        : undefined
      if (rolloverSeed !== undefined) {
        // Fail-closed: an unreadable or unprovable recorded seed rejects
        // this activation (the catch below records the diagnostic) instead
        // of silently downgrading a committed checkpoint return to a blank
        // child.
        const resolved = await this.recordedCheckpointPrefix(rolloverSeed)
        recordedSeed = resolved.prefix
        recordedSeedCut = SessionLogOffset(resolved.prefix.length)
      }
      const lineageParent = forkedFrom ?? (!persisted ? this.requireLedger().previousSessionForMember(member.memberId) : undefined)
      let recoveryCarried = 0
      const seededFromLedger = recordedSeed !== undefined
      const effectiveParent = recordedSeed !== undefined ? rolloverSeed!.sourceSessionId : lineageParent
      const seedOptions = options?.seed !== undefined && options.inheritedEventCount !== undefined
        ? { seed: options.seed, inheritedEventCount: options.inheritedEventCount }
        : recordedSeed !== undefined && recordedSeedCut !== undefined
          ? { seed: recordedSeed, inheritedEventCount: recordedSeedCut }
          : {}
      created = persisted
        ? await this.ctx.agents.resume({ resumeSessionId: member.sessionId, agentOptions, setup })
        : await this.ctx.agents.create({
            sessionId: member.sessionId,
            // A context renewal records its fork lineage so the archived
            // previous Session stays discoverable from the durable header; a
            // checkpoint return parents at the seed source and marks the
            // fork seeded with its exact inherited prefix length.
            meta: {
              cwd: workspacePath,
              agentPreset: member.presetId,
              ...(effectiveParent === undefined ? {} : { parentSession: effectiveParent }),
              ...(options?.seed === undefined && !seededFromLedger ? {} : { isSeeded: true }),
            },
            ...seedOptions,
            agentOptions,
            setup,
          })
      this.memberRuntime.mountMemberSkillProvider(member, created.agent.ctx, skillSelection)
      // Both capability effects are now live (the tool restriction inside
      // `setup`, the skill selection here): record the intent the surface
      // reflects so a later edit or retry compares against reality instead
      // of against this request's own history.
      this.memberRuntime.recordAppliedCapabilities(member.memberId, member.capabilities)
      await workspace.attachSession(member.sessionId)
      this.handles.set(member.memberId, created)
      this.memberBySessionId.set(member.sessionId, member.memberId)
      this.modelSelections.set(member.memberId, selected)
      this.assertSeatModel(member.memberId, created.agent, 'activation')
      this.clearMemberFailure(member.memberId, 'activation')
      this.clearMemberFailure(member.memberId, 'capabilityApply')
      this.nameMemberSession(member, created.agent)
      // The one-shot pressure notice needs no explicit re-arm here: it latches
      // on durable Session evidence, and a fresh generation's own event span
      // starts empty — a new Session is itself the re-arm.
      // Snapshot whether this generation had already started its own turns
      // BEFORE any recovery delivery below: the handoff steer and the Inbox
      // wake legitimately append `turn/start` to this Session, and those must
      // never be mistaken for the generation having run on its own.
      const generationStarted = created.agent.session.ownEvents().some(event => event.type === 'turn/start')
      // A restart between a durable rollover intent and its swap replays the
      // old Session; the projection still carries the intent, so finish the
      // transition (or keep waiting for the containing turn) from here.
      if (persisted) {
        const inheritedEventCount = created.agent.session.inheritedEventCount
        const state = foldTeamContextProjection(
          created.agent.session.ownEvents(),
          { sessionId: created.agent.session.id, inheritedEventCount },
          this.contextProjectionHost,
        )
        if (state.pending !== null) this.contextManagement.recoverPendingTransition(member.memberId, created.agent, member.sessionId)
        // A restart between one checkpoint's durable result and its quiet
        // follow-up delivery repairs exactly once; delivered continuations
        // stay delivered through the projection's own delivery record.
        this.contextManagement.repairContinuations(created.agent, state)
        // A restart after the rollover committed but before the handoff was
        // delivered activates the new Session with no handoff in its own
        // log — never treat that as an ordinary blank Member Session. The
        // operation's recorded previous Session (the lineage parent) still
        // holds the intent; rebuild the handoff from it. Presence is judged
        // by the projection boundary alone: every handoff this Host ever
        // published classifies under the context source's recognizer,
        // including the history the read-time conversion renamed.
        if (!state.boundaries.some(boundary => boundary.kind === 'handoff')) {
          await this.reconstructMissingHandoff(member, created.agent)
        }
        // Carried input redelivery binds to the committed transition target —
        // this Session — never to the handoff's presence: a crash after the
        // handoff landed but before the carried enqueue still replays here.
        recoveryCarried = await this.replayCarriedInput(member, created.agent, generationStarted)
      } else if (forkedFrom === undefined && lineageParent !== undefined) {
        // A restart recreated a Session that never materialized before the
        // crash (the rollover committed, its activation failed, and this
        // create path just rebuilt it from the ledger binding alone): the
        // same handoff reconstruction applies from the ledger's recorded
        // previous Session, and the old generation's unconsumed post-intent
        // input — the durable fold, the same truth the live transition uses —
        // rides behind the handoff exactly as it would have. The rollover's
        // own activation passes its fork parent explicitly and delivers the
        // handoff right after — that delivery is the plan, never this
        // recovery.
        await this.reconstructMissingHandoff(member, created.agent)
        recoveryCarried = await this.replayCarriedInput(member, created.agent, generationStarted)
      }
      // The ordinary Inbox wake runs LAST, after any recovery delivery above:
      // the handoff must stay the first model-facing context of a recovered
      // generation, with carried input behind it and rederived Team facts
      // behind that. When recovery redelivered carried input, the wake is
      // sequenced behind it (its own follow-up turn) so the steer lane can
      // never leapfrog the carried messages. A rollover activation defers the
      // wake entirely — its caller delivers the handoff (and carried input)
      // first and rederives the Inbox afterwards.
      if (options?.deferNotify !== true) {
        this.notifyMember(created.agent, {
          kind: 'activation',
          ...(lineageParent === undefined ? {} : { previousSessionId: lineageParent }),
        }, recoveryCarried > 0)
      }
    } catch (error) {
      await created?.dispose()
      this.modelSelections.delete(member.memberId)
      this.memberRuntime.forgetMember(member.memberId)
      const message = error instanceof Error ? error.message : String(error)
      this.ctx.logger.warn(`agent-team: activation failed for member '${this.memberLabel(member.memberId)}': ${message}`)
      this.setActivationDiagnostic(member.memberId, this.activationDiagnosticOf(error, member.sessionId))
    } finally {
      // Activation only changes this Workspace's presence projection.
      this.emitMemberPresenceChanged(member)
    }
  }


  /**
   * Rebuild one enabled Member in place from its persisted Session.
   *
   * A bundle-row reload tears down the preset roster subtree, which prunes the
   * standing mount while live agents keep their dead scope bindings: the
   * Member keeps its session but loses its composed tools and services.
   * Re-running the preset composition requires a fresh Agent, and disposal is
   * the cost — the Web Client marks the recreated Session unavailable until it
   * is reopened, the same trade the shipped suspend/resume cycle makes.
   */
  private reactivateMember(memberId: AgentTeamMemberId): Promise<boolean> {
    return this.enqueueLifecycle(memberId, async () => {
      const member = this.requireLedger().getMember(memberId)
      if (member === undefined || member.state !== 'enabled') return false
      const stale = this.handles.get(memberId)
      if (stale !== undefined) {
        this.handles.delete(memberId)
        this.modelSelections.delete(memberId)
        this.memberRuntime.forgetMember(memberId)
        // The composition-loss diagnostic this heal answers is stale once the
        // rebuild starts; a later activation must not resurface it.
        this.clearMemberFailure(memberId, 'compaction')
        this.emitAutoCompactionChanged(memberId)
        await stale.dispose()
      }
      await this.activateMember(member)
      return this.handles.has(memberId)
    })
  }

  /**
   * Default an untitled Member Session to its handle so the ordinary Session
   * list names it. An explicit rename or any earlier title always wins; the
   * cosmetic default never fails Member activation.
   */
  private nameMemberSession(member: AgentTeamAgentMember, agent: Agent): void {
    const sessionTitle = this.ctx.get('sessionTitle')
    if (sessionTitle === undefined) return
    try {
      if (sessionTitle.get(agent.session) !== undefined) return
      sessionTitle.rename(agent.session, member.handle)
    } catch {
      // The composition may carry no session-title service, or the rename may
      // race its disposal; the Member works identically without the title.
    }
  }

  private validateMemberPreset(agentCtx: Context, member: AgentTeamAgentMember): void {
    const scope = scopeOf(agentCtx)
    const teamMessage = this.ctx.tools.get('team_message', scope)
    if ((teamMessage as Record<PropertyKey, unknown> | undefined)?.[AGENT_TEAM_PRESET_MARKER] !== true) {
      // `agentPresets.mount` already rejected an unscoped context, so a scope
      // key the harness sees but this bundle does not means the two sides
      // loaded different module instances of @deepseek-ai/dsh-scope (the
      // common trigger is running the CLI from source via tsx).
      if (scope === undefined) throw new Error(teamPresetScopeMismatchMessage(isTsxDevMode()))
      throw new Error('selected preset is not team-enabled')
    }
    const available = new Set(this.ctx.tools.schemas(scope).map(tool => tool.name))
    // The Orchestrator's surface deliberately withholds the mutation-capable
    // Team tools, so the required set follows the Member's role: a withheld
    // tool is not a broken preset composition.
    const missing = requiredTeamToolNames(member).filter(name => !available.has(name))
    if (missing.length > 0) throw new Error(`team-enabled preset is missing tools: ${missing.join(', ')}`)
  }

  private memberStatus(member: AgentTeamAgentMember): AgentTeamAgentMemberStatus {
    const seat = this.seatStatus(member)
    const instances = this.instanceStatuses(member, seat.presence)
    // The seat works while any instance works; only slot 0 can put it in error.
    const presence = seat.presence === 'available' && instances.some(instance => instance.presence === 'working') ? 'working' : seat.presence
    return Object.freeze({ ...seat, presence, instances })
  }

  private seatStatus(member: AgentTeamAgentMember): Omit<AgentTeamAgentMemberStatus, 'instances'> {
    // The five states with no live surface report 'pending' literally: no
    // apply can be in force there, and a literal cannot inherit a stale
    // applied-record left behind by a torn-down surface.
    if (member.state === 'inactive') return Object.freeze({ member, availability: 'inactive', presence: 'unavailable', capabilityState: 'pending' })
    if (member.state === 'archived') return Object.freeze({ member, availability: 'archived', presence: 'unavailable', capabilityState: 'pending' })
    if (member.state === 'suspended') return Object.freeze({ member, availability: 'suspended', presence: 'unavailable', capabilityState: 'pending' })
    const failures = this.memberFailures.get(member.memberId)
    if (failures?.activation !== undefined) return Object.freeze({ member, availability: 'unavailable', presence: 'unavailable', capabilityState: 'pending', diagnostic: failures.activation })
    const handle = this.handles.get(member.memberId)
    if (handle === undefined) return Object.freeze({ member, availability: 'unavailable', presence: 'unavailable', capabilityState: 'pending' })
    const capabilityState: 'applied' | 'pending' = this.memberRuntime.appliedCapabilitiesMatch(member.memberId, member.capabilities) ? 'applied' : 'pending'
    // A rollover commits its ledger binding before the old generation retires
    // and the new one activates; during that window the live handle still runs
    // the previous Session. The Member stays visible but must not report the
    // new binding as active — a Client following the row would otherwise open
    // a Session that does not exist yet.
    if (handle.agent.id !== member.sessionId) return Object.freeze({ member, availability: 'unavailable', presence: 'unavailable', capabilityState, diagnostic: { class: 'rollover' as const, detail: 'context rollover in progress' } })
    if (this.ctx.agentPresets.composedPreset(handle.agent.ctx) === undefined) {
      return Object.freeze({ member, availability: 'active', presence: 'error', capabilityState, diagnostic: { class: 'preset-composition' as const, detail: ORPHANED_MEMBER_DIAGNOSTIC } })
    }
    const runtimeError = failures?.runtime ?? failures?.compaction
    // A provider-poisoned Session outranks the plain runtime error: identical
    // 4xx rejections before any usage mean re-queueing cannot recover this
    // seat (task-11 item 1), and the detail carries the failing-Turn count the
    // sidebar shows. Session-scoped so a renewal or rollover drops it.
    const poison = failures?.providerPoison
    if (poison !== undefined && poison.sessionId === member.sessionId) return Object.freeze({ member, availability: 'active', presence: 'error', capabilityState, diagnostic: { class: 'runtime' as const, detail: poison.detail } })
    if (runtimeError !== undefined) return Object.freeze({ member, availability: 'active', presence: 'error', capabilityState, diagnostic: { class: 'runtime' as const, detail: runtimeError } })
    // A failed apply outranks the plain success row but not a live runtime
    // error: the Member runs, yet its stored configuration is ahead of the
    // surface until the effect lands. The warning digest rides along — the
    // unknown-name signal and the apply failure answer different questions.
    if (failures?.capabilityApply !== undefined) {
      const capabilityWarnings = this.memberRuntime.capabilityWarningsFor(member.memberId)
      return Object.freeze({
        member, availability: 'active', presence: 'error', capabilityState, diagnostic: failures.capabilityApply,
        ...(capabilityWarnings === undefined ? {} : { capabilityWarnings }),
      })
    }
    // Capability warnings are runtime-derived at activation (handles-scoped,
    // like failures): absent while capabilities resolve cleanly.
    const capabilityWarnings = this.memberRuntime.capabilityWarningsFor(member.memberId)
    return Object.freeze({
      member, availability: 'active', presence: handle.agent.status === 'running' ? 'working' : 'available',
      capabilityState,
      ...(capabilityWarnings === undefined ? {} : { capabilityWarnings }),
    })
  }

  private setMemberFailure(memberId: AgentTeamMemberId, slot: 'runtime' | 'compaction', message: string): void {
    const failures = this.memberFailures.get(memberId) ?? {}
    failures[slot] = message
    this.memberFailures.set(memberId, failures)
  }

  /** Store one structured activation diagnostic; runtime/compaction slots stay plain messages. */
  private setActivationDiagnostic(memberId: AgentTeamMemberId, diagnostic: AgentTeamMemberDiagnostic): void {
    const failures = this.memberFailures.get(memberId) ?? {}
    failures.activation = Object.freeze(diagnostic)
    this.memberFailures.set(memberId, failures)
  }

  /** Store the post-commit configuration apply failure; cleared when the effect lands or a later activation succeeds. */
  private setCapabilityApplyDiagnostic(memberId: AgentTeamMemberId, diagnostic: AgentTeamMemberDiagnostic): void {
    const failures = this.memberFailures.get(memberId) ?? {}
    failures.capabilityApply = Object.freeze(diagnostic)
    this.memberFailures.set(memberId, failures)
  }

  /**
   * Route one activation failure to its diagnostic class: preset composition
   * failures by their own error class, session failures by the seam's typed
   * classification (our call sites carry it directly; a Harness resume
   * failure carries it through the cause chain), everything else as an
   * unclassified activation failure.
   */
  private activationDiagnosticOf(error: unknown, sessionId: SessionId): AgentTeamMemberDiagnostic {
    if (error instanceof PresetCompositionError) return { class: 'preset-composition' as const, detail: error.message }
    const failure = error instanceof StoredSessionReadError ? error.failure : sessionFailureOf(error, sessionId)
    if (failure !== undefined) {
      const shared = { detail: failure.detail, ...(failure.location === undefined ? {} : { location: failure.location }), sessionId: failure.sessionId }
      return failure.kind === 'refused' ? { class: 'session-refused' as const, ...shared } : { class: 'session-unreadable' as const, ...shared }
    }
    return { class: 'activation' as const, detail: error instanceof Error ? error.message : String(error) }
  }

  /**
   * The seat's model is authoritative (human ruling): a pick made in the
   * native composer is recorded as a pending `model/selection`, and since dsh
   * 0.2.2 no plugin can rewrite the route of a request, so the seat must undo
   * the pick before the next step prepares. Whenever the Session's projected
   * next selection differs from the seat's, append the seat's selection: the
   * label then shows what will run, and the next request header consumes it.
   * Loop-safe: the appended event equals the seat's selection, so it never
   * differs.
   */
  private assertSeatModel(memberId: AgentTeamMemberId, agent: Agent, reason: string): void {
    const seat = this.modelSelections.get(memberId)?.current
    if (seat === undefined || this.handles.get(memberId)?.agent !== agent) return
    const wanted = seatModelSelection(seat)
    const next = projectedNextModelSelection(agent.session.ownEvents())
    // A fresh Session has no selection yet: its first request header records the seat's.
    if (next === null || sameModelSelection(next, wanted)) return
    try {
      agent.session.append('model/selection', wanted as ModelSelection)
      this.ctx.logger.info(`agent-team: ${this.memberScope(memberId)} model selection re-asserted to the seat's ${wanted.provider}/${wanted.model} (${reason})`)
    } catch (error) {
      this.ctx.logger.warn(`agent-team: ${this.memberScope(memberId)} could not re-assert the seat model (${reason}): ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private clearMemberFailure(memberId: AgentTeamMemberId, slot: 'activation' | 'runtime' | 'compaction' | 'capabilityApply' | 'providerPoison'): boolean {
    const failures = this.memberFailures.get(memberId)
    if (failures === undefined || failures[slot] === undefined) return false
    if (Object.keys(failures).length === 1) this.memberFailures.delete(memberId)
    else delete failures[slot]
    return true
  }

  /**
   * Task-11 item 1: store the sticky provider-poison diagnosis (the plain
   * `runtime` slot would be cleared by every `running` status poll) and
   * refresh presence so the sidebar shows the failing-Turn count. On the one
   * threshold crossing, also fire the Team-room notice — never awaited into
   * the session event path that reached us; a notice failure is logged only —
   * and hand the seat to the auto-recovery that returns immediately while
   * the default-OFF setting keeps it a flag (task-11 item 2).
   */
  private onMemberPoisoned(memberId: AgentTeamMemberId, verdict: AgentTeamPoisonVerdict, crossed: boolean): void {
    const detail = `provider-poisoned session: ${verdict.failedTurns} consecutive identical provider failures (${verdict.signature}, zero usage); re-queueing cannot recover this seat — switch its model or start it from a new context`
    const failures = this.memberFailures.get(memberId) ?? {}
    failures.providerPoison = Object.freeze({ detail, failedTurns: verdict.failedTurns, sessionId: verdict.sessionId })
    this.memberFailures.set(memberId, failures)
    this.ctx.logger.warn(`agent-team: ${this.memberScope(memberId, verdict.sessionId)} ${detail}`)
    const member = this.ledger?.getMember(memberId)
    if (member !== undefined) this.emitMemberPresenceChanged(member)
    if (crossed) {
      this.sendPoisonNotice(memberId, verdict).catch(error => {
        this.ctx.logger.warn(`agent-team: poisoned-seat notice for '${memberId}' failed: ${error instanceof Error ? error.message : String(error)}`)
      })
      this.autoRecoverPoisonedMember(memberId, verdict).catch(error => {
        this.ctx.logger.warn(`agent-team: poisoned-seat auto-recovery for '${memberId}' failed: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
  }

  /** The streak ended (a clean recorded Turn, or a non-matching failure): drop the diagnosis so presence recovers. */
  private onMemberPoisonCleared(memberId: AgentTeamMemberId): void {
    if (!this.clearMemberFailure(memberId, 'providerPoison')) return
    this.ctx.logger.info(`agent-team: ${this.memberScope(memberId)} provider-poison diagnosis cleared`)
    const member = this.ledger?.getMember(memberId)
    if (member !== undefined) this.emitMemberPresenceChanged(member)
  }

  /**
   * The Team-room card for the threshold crossing: one durable message on the
   * workspace's first live Channel naming the seat, the consecutive failed-Turn
   * count, and the @Lead/@Architect mentions (unresolvable handles stay prose —
   * the ledger resolves mentions only against live Channel Members). The
   * deterministic requestId makes a crash-time re-send resolve to the message
   * already committed instead of a second card. The `[agent-team host]`
   * prefix carries provenance: the ledger has no host actor kind, so the card
   * posts under the Human actor like every other host-authored message, and
   * the prefix keeps it from reading as the operator's own words.
   */
  private async sendPoisonNotice(memberId: AgentTeamMemberId, verdict: AgentTeamPoisonVerdict): Promise<void> {
    const ledger = this.ledger
    const member = ledger?.getMember(memberId)
    const workspaceId = ledger?.workspacesOf(memberId)[0]
    if (ledger === undefined || member === undefined || workspaceId === undefined) return
    const channelRef = ledger.view({ workspaceId }).channels[0]?.channelRef
    if (channelRef === undefined) return
    await this.sendMessageAs(agentTeamHumanActor(), {
      requestId: `poisoned:${verdict.sessionId}:${verdict.turn}` as AgentTeamRequestId,
      workspaceId,
      channelRef,
      body: `[agent-team host] Provider-poisoned seat: @${member.handle} failed ${verdict.failedTurns} consecutive Turns (provider ${verdict.signature}, zero usage) — re-queueing cannot recover it; switch its model or start it from a new context. @Lead @Architect`,
    })
  }

  /**
   * Task-11 item 2 (default OFF): when the `poisonRecovery` row is enabled,
   * recover the poisoned seat at its threshold crossing without touching any
   * log — first an optional swap of the Member's model to the configured route
   * (the operator's K), then a fresh context: the renewal archives the
   * poisoned Session's log untouched and the new Session starts with no replay
   * state, so queued Turns stop replaying the identical rejection. Off by
   * default this returns before anything runs (diagnosis + card are the whole
   * crossing), and every refusal — host paused, seat still running past the
   * deadline, an activation that failed on the fresh Session — is reported to
   * the log alone: the Team-room card already put an operator on the case.
   */
  private async autoRecoverPoisonedMember(memberId: AgentTeamMemberId, verdict: AgentTeamPoisonVerdict): Promise<void> {
    // A row patched before this schema can arrive with no section at all —
    // which must read as the default, not as a crash at the crossing.
    const settings = this.config.poisonRecovery
    if (settings?.enabled?.get() !== true) return
    const ledger = this.ledger
    const member = ledger?.getMember(memberId)
    const workspaceId = ledger?.workspacesOf(memberId)[0]
    if (ledger === undefined || member === undefined || workspaceId === undefined) return
    // The crossing arrives the moment `turn/end` errors, while that errored
    // generation may still count as running — and a renewal refuses until the
    // seat's agent is idle. Wait it out; the check after the wait lets an
    // operator who recovered the seat by hand win instead of racing them.
    const agentId = this.handles.get(memberId)?.agent.id
    const deadline = Date.now() + POISON_AUTO_RECOVERY_IDLE_WAIT_MS
    while (agentId !== undefined && this.runningAgents.has(agentId) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    const latest = this.ledger?.getMember(memberId)
    if (latest === undefined || latest.sessionId !== verdict.sessionId) return
    const provider = settings.provider?.get()
    const model = settings.model?.get()
    if (provider !== undefined && model !== undefined) {
      try {
        await this.updateMember({
          requestId: `poison-recovery-model-${verdict.sessionId}-${verdict.turn}` as AgentTeamRequestId,
          memberId,
          handle: latest.handle,
          description: latest.description,
          model: { provider, model },
        })
      } catch (error) {
        // The fresh context is the promise this setting makes; a rejected
        // route edit must not silently disable it. The swap's own failure
        // stays loud in the log either way.
        this.ctx.logger.warn(`agent-team: ${this.memberScope(memberId, verdict.sessionId)} poisoned-seat model swap to ${provider}/${model} failed: ${error instanceof Error ? error.message : String(error)}; continuing with the Member's current route`)
      }
    }
    await this.clearMemberContext({
      requestId: `poison-recovery-${verdict.sessionId}-${verdict.turn}` as AgentTeamRequestId,
      workspaceId,
      memberId,
    })
    // The renewal already moved the Session past the diagnosis; dropping the
    // slot is what lets presence recover instead of staying flagged.
    this.onMemberPoisonCleared(memberId)
    this.ctx.logger.info(`agent-team: ${this.memberScope(memberId, verdict.sessionId)} provider-poison auto-recovered with a new context${provider !== undefined && model !== undefined ? ` on ${provider}/${model}` : ''}`)
  }

  private requireWorkspace(workspaceId: AgentTeamViewRequest['workspaceId']) {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) throw new Error(`unknown Workspace '${workspaceId}'`)
    return workspace
  }

  /** A seat's '@handle' and the Thread its slot's running Turn was delivered for; undefined for an unknown seat. */
  private activityIdentity(memberId: AgentTeamMemberId, slot: number): { readonly handle: string; readonly threadRef?: AgentTeamThreadRef } | undefined {
    const member = this.ledger?.getMember(memberId)
    if (member === undefined) return undefined
    const handle = member.handle.startsWith('@') ? member.handle : `@${member.handle}`
    const threadRef = slot === 0 ? this.activityThreads.get(memberId) : this.slotActivityThreads.get(slotKey(memberId, slot))
    return threadRef === undefined ? { handle } : { handle, threadRef }
  }

  /** Bumps the activity epoch for the seat's Workspaces; wakes only activity waiters. */
  private invalidateActivity(memberId: AgentTeamMemberId): void {
    const workspaces = this.ledger?.workspacesOf(memberId) ?? []
    if (workspaces.length === 0) return
    this.emitChanged(workspaces.map(workspaceId => ({ kind: 'activity' as const, workspaceId })))
  }

  /** Remember the Thread a seat's Turn was delivered for; an empty delivery leaves no Thread to show. */
  private noteActivityThread(memberId: AgentTeamMemberId, notifications: readonly { readonly item: { readonly thread: { readonly threadRef: AgentTeamThreadRef } } }[]): void {
    const threadRef = notifications[0]?.item.thread.threadRef
    if (threadRef === undefined) this.activityThreads.delete(memberId)
    else this.activityThreads.set(memberId, threadRef)
  }

  private requireLedger(): AgentTeamLedger {
    if (this.ledger === undefined || this.domain === undefined) throw new Error('agent-team service is not initialized')
    return this.ledger
  }

  private requireAccepting(): void {
    if (!this.accepting) throw new Error('agent-team service is shutting down')
  }

  /**
   * Change invalidation for a Turn notice or Turn record written by the recorder. It runs the same change
   * step as `emitCommitted` and nothing else: no `agent-team/committed` listener, participation notice or wake.
   */
  private emitRecorded(receipt: AgentTeamOperationReceipt): void {
    const ledger = this.requireLedger()
    const operation = ledger.getOperation(receipt.operationId)
    if (operation === undefined) {
      this.afterCommit('change invalidation', () => this.emitChanged())
      return
    }
    this.afterCommit('change invalidation', () => this.emitChanged(ledger.changeScopesOf(operation)))
  }

  private emitCommitted(receipt: AgentTeamOperationReceipt): void {
    // Everything below runs after the ledger append, so nothing here may turn
    // a committed operation into a failed Remote call. Each effect that runs
    // third-party code — Cordis listeners, change waiters, agent wakes — goes
    // through `afterCommit`; the ordering itself is unchanged: listeners,
    // then Client invalidation, then the participation notice, then wakes.
    this.afterCommit('commit listener dispatch', () => this.ctx.emit('agent-team/committed', { receipt }))
    const operation = this.ledger?.getOperation(receipt.operationId)
    if (operation === undefined) {
      this.afterCommit('change invalidation', () => this.emitChanged())
      return
    }
    const ledger = this.requireLedger()
    this.afterCommit('change invalidation', () => this.emitChanged(ledger.changeScopesOf(operation)))
    if (operation.kind === 'team/member-workspace-joined' || operation.kind === 'team/member-workspace-left') {
      this.afterCommit('participation notice', () => {
        const agent = this.handles.get(operation.data.memberId)?.agent
        if (agent === undefined) return
        const path = this.ctx.workspaceRegistry.get(operation.data.workspaceId)?.path
        const text = `Team participation changed: you have ${operation.kind === 'team/member-workspace-joined' ? 'joined' : 'left'} Workspace ${operation.data.workspaceId}${path === undefined ? ' (path unavailable)' : ` (${JSON.stringify(path)})`}.\nCurrent Workspace ids: ${ledger.workspacesOf(operation.data.memberId).join(', ')}. This replaces earlier participation information. Your Session and cwd have not moved.`
        const notice = createUserMessage({ content: [{ type: 'text', text }],
          source: { kind: AGENT_TEAM_PLUGIN_ID, form: 'notice', summary: 'Team Workspace participation changed' } })
        // Delivered from durable facts; a failed wake cannot roll back the
        // committed participation — the next notice rederives it.
        if (agent.status === 'idle' || agent.inbox.nextTurn.some(message => message.source.kind === 'user')) agent.followup(notice)
        else agent.steer(notice)
      })
    }
    for (const memberId of ledger.affectedMembersOf(operation)) {
      const handle = this.handles.get(memberId)
      if (handle !== undefined) {
        this.afterCommit(`notification for '${this.memberLabel(memberId)}'`,
          () => this.notifyMember(handle.agent, { kind: 'commit', receipt, operationKind: operation.kind }))
      }
    }
    // Task acceptance no longer schedules standalone auto compaction: it is
    // a semantic checkpoint/context cue (delivered as ordinary Team
    // notification), and the Team pressure policy owns compaction entry.
  }

  /**
   * Run one effect that follows the ledger append. The operation is durable by
   * the time this runs, so a delivery or listener failure degrades to a log
   * line: the Remote answer stays the committed result instead of a false
   * rollback, and an Inbox wake that failed clears its own signature, so the
   * next commit touching that Member rederives the same durable facts and
   * retries without appending a second operation.
   *
   * An invariant divergence is the deliberate exception — the invariant
   * companion re-raises it on the caller's frame precisely to stay loud, and
   * swallowing it would silence a failed integrity check.
   */
  private afterCommit(label: string, effect: () => void): void {
    try {
      effect()
    } catch (error) {
      if (error instanceof AgentTeamInvariantError) throw error
      this.ctx.logger.warn(`agent-team: post-commit ${label} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Model-visible active-Claim labels for the pressure notice. */
  private activeClaimLabels(memberId: AgentTeamMemberId): readonly string[] {
    const ledger = this.ledger
    if (ledger === undefined) return []
    const labels: string[] = []
    for (const claim of ledger.activeClaimsForMember(memberId)) {
      if (claim.state !== 'active') continue
      labels.push(`${claim.claimRef} (${claim.direction})`)
    }
    return labels
  }

  /** Model-visible running/stopping job labels for the pressure notice. */
  private runningJobLabels(memberId: AgentTeamMemberId): readonly string[] {
    const handle = this.handles.get(memberId)
    if (handle === undefined) return []
    const jobs = handle.agent.ctx.get('jobs')
    if (jobs === undefined) return []
    return jobs.list(handle.agent)
      .filter((job: { status: string }) => job.status === 'running' || job.status === 'stopping')
      .map((job: { id: string; name?: string }) => `${job.name ?? job.id}`)
  }

  private emitAutoCompactionChanged(memberId: AgentTeamMemberId): void {
    for (const workspaceId of this.ledger?.workspacesOf(memberId) ?? []) this.emitPresenceChanged(workspaceId)
  }

  /**
   * Presence-only invalidation: Agent running/idle/activation/failure changes
   * alter no durable projection, so only members/presence subscribers wake —
   * the workspace catalog and the scope-less Inbox subscriptions stay parked.
   */
  private emitPresenceChanged(workspaceId: WorkspaceId): void {
    this.emitChanged([{ kind: 'presence', workspaceId }])
  }

  /** Presence invalidation in every Workspace the Member participates in — each panel listing it must refresh. */
  private emitMemberPresenceChanged(member: AgentTeamAgentMember): void {
    for (const workspaceId of this.requireLedger().workspacesOf(member.memberId)) this.emitPresenceChanged(workspaceId)
  }

  /**
   * The stable correlation group every Member-scoped diagnostic line carries:
   * the ledger's Member id and the Session that owns the effect, with the
   * renameable handle as readable context only. The Session resolves from the
   * live generation first and from the ledger binding second, so a line about
   * a disposed or failed generation still names the Session it concerns.
   */
  private memberScope(memberId: AgentTeamMemberId, sessionId?: SessionId): string {
    const handle = this.ledger?.getMember(memberId)?.handle
    const session = sessionId ?? this.handles.get(memberId)?.agent.session?.id ?? this.ledger?.getMember(memberId)?.sessionId
    return `member '${handle ?? memberId}' memberId '${memberId}'${session === undefined ? '' : ` session '${session}'`}`
  }

  /** The business identity one notification line states, so a wake is traceable to what caused it. */
  private notificationCauseText(cause: NotificationCause): string {
    if (cause.kind === 'commit') {
      return `requestId '${cause.receipt.requestId}' operationId '${cause.receipt.operationId}' operation '${cause.operationKind}' sequence ${cause.receipt.sequence}`
    }
    if (cause.kind === 'transition') {
      return `session transition requestId '${cause.requestId}' previousSession '${cause.previousSessionId}'`
    }
    if (cause.kind === 'activation') {
      return cause.previousSessionId === undefined
        ? 'Member activation'
        : `Member activation previousSession '${cause.previousSessionId}'`
    }
    return 'running transition'
  }

  /** The unread facts one notice covers, bounded to what identifies them durably. */
  private notificationIdentity(notifications: ReturnType<AgentTeamLedger['notificationFacts']>): string {
    let newest = 0
    for (const { item } of notifications) newest = Math.max(newest, item.newestSequence)
    return `${notifications.length} unread Thread(s), newest unread fact sequence ${newest}`
  }

  /**
   * Wake from durable unread state with bounded facts for direct and
   * state-changing work. One correlated line states what the wake did: which
   * business operation or lifecycle step caused it, which delivery attempt it
   * spent, and whether the notice was queued, already carried by a recovery
   * instruction, skipped, or failed. A queued notice is delivery intent —
   * never evidence that the model read it.
   *
   * A delivery failure is contained here instead of escaping to the commit
   * boundary: the operation is already durable, so a failed wake must not read
   * as a failed write, and this line names the Member, Session, and attempt the
   * generic post-commit warning could not. Only an invariant divergence still
   * leaves on the caller's frame.
   */
  private notifyMember(agent: Agent, cause: NotificationCause, sequenced = false): void {
    const member = this.memberForAgent(agent)
    if (member === undefined) {
      this.ctx.logger.debug(`agent-team: Team Inbox notice not attempted for session '${agent.id}' cause ${this.notificationCauseText(cause)}: the Agent is not a Team Member`)
      return
    }
    if (member.state !== 'enabled') {
      this.ctx.logger.debug(`agent-team: Team Inbox notice not attempted for ${this.memberScope(member.memberId, agent.id)} cause ${this.notificationCauseText(cause)}: the Member is ${member.state}`)
      return
    }
    const seatInbox = this.requireLedger().notificationFacts(member.memberId)
    // Task-16: the seat's own warm Turns are limited (contract §4.2), so a delivery that
    // would open a second warm Turn inside the window coalesces into the one already owed.
    // The gate is consulted without recording, and the start is recorded only once the
    // notice is actually queued below: a wake that failed, or was already carried by a
    // recovery instruction, started no warm Turn and must not spend the window.
    const warmLimited = !this.warmStartAllowed(member.memberId, Date.now(), { record: false })
    // Multi-instance seats: Threads routed to an extra slot are delivered there; slot 0 keeps the rest.
    const notifications = this.routeToInstances(member, seatInbox)
    const delegated = notifications.length !== seatInbox.length
    this.turnRecorder.noteDelivered(member.memberId, notifications.map(entry => entry.item.thread.threadRef))
    this.noteActivityThread(member.memberId, notifications)
    const scope = this.memberScope(member.memberId, agent.id)
    const causeText = this.notificationCauseText(cause)
    if (notifications.length === 0) {
      this.notifiedInbox.delete(member.memberId)
      this.ctx.logger.debug(`agent-team: Team Inbox notice not attempted for ${scope} cause ${causeText}: the Member has no unread Team facts`)
      return
    }
    // Any ordinary next-turn input already queued (a rollover's or recovery's
    // carried messages) forces sequencing regardless of the caller: a steer
    // would claim the nearest step boundary and leapfrog the carried turn.
    if (!sequenced) {
      sequenced = agent.inbox.nextTurn.some(message => message.source.kind === 'user')
    }
    const signature = JSON.stringify(notifications.map(({ item }) => [
      item.thread.threadRef, item.thread.revision, item.unreadCount, item.directCount, item.newestSequence,
    ]))
    const facts = this.notificationIdentity(notifications)
    // An unchanged rederivation spends no attempt: the delivery already made
    // for these facts stands, which is what keeps a repeated commit's logging
    // bounded.
    if (this.notifiedInbox.get(member.memberId) === signature) {
      this.ctx.logger.debug(`agent-team: Team Inbox notice not attempted for ${scope} cause ${causeText}: the same unread facts (${facts}) already have a delivery attempt`)
      return
    }
    const pending = [...agent.inbox.nextStep, ...agent.inbox.nextTurn]
    // steerResume already combines the recovery instruction and these durable
    // facts. Its synchronous running transition must not replace that notice.
    if (pending.some(message => this.isRecoveryNotice(message))) {
      this.notifiedInbox.set(member.memberId, signature)
      this.ctx.logger.info(`agent-team: Team Inbox notice carried by the queued recovery instruction for ${scope} cause ${causeText} (${facts}): queued with that recovery instruction, not yet read by the model`)
      return
    }
    // A delivery that would open a second warm Turn inside the window waits for it: the facts stay
    // durable, and one deferred re-derivation carries everything that arrived meanwhile.
    const opensTurn = agent.status === 'idle'
    if (opensTurn && warmLimited) {
      this.deferWarmDelivery(member.memberId, cause, sequenced)
      this.ctx.logger.info(`agent-team: Team Inbox notice for ${scope} cause ${causeText} coalesced: the seat's warm-start limit is spent, one delivery is deferred to the window end (${facts})`)
      return
    }
    const existingInboxHint = pending.find(message => this.isInboxNotice(message))
    if (existingInboxHint !== undefined) agent.inbox.remove(existingInboxHint.id)
    const hint = createUserMessage({
      content: [{ type: 'text', text: delegated
        ? `${this.notificationText(notifications, member.memberId)}\n\n${SLOT_ZERO_NOTE}`
        : this.notificationText(notifications, member.memberId) }],
      source: { kind: AGENT_TEAM_PLUGIN_ID, form: 'notice', summary: INBOX_NOTICE_SUMMARY },
    })
    this.notifiedInbox.set(member.memberId, signature)
    // The attempt is this delivery, counted apart from the business request
    // that revealed the facts: a later retry after a failure is the next
    // attempt over the same durable facts, not a second operation.
    const attempt = (this.notificationAttempts.get(member.memberId) ?? 0) + 1
    this.notificationAttempts.set(member.memberId, attempt)
    try {
      // Steer normally claims the nearest step boundary — which would
      // preempt carried input that a rollover or crash recovery queued as
      // ordinary next-turn messages. The sequenced mode enqueues the
      // rederived Inbox as its own follow-up turn instead, so the delivery
      // order stays handoff → carried input → rederived Inbox.
      if (sequenced) agent.followup(hint)
      else agent.steer(hint)
    } catch (error) {
      this.clearMemberNotificationState(member.memberId)
      if (error instanceof AgentTeamInvariantError) throw error
      this.ctx.logger.warn(`agent-team: Team Inbox notice delivery failed for ${scope} cause ${causeText} attempt ${attempt} (${facts}): ${failureDetail(error)}; the operation is committed and stands, and the notice state was cleared so the next fact touching this Member rederives and retries it`)
      return
    }
    if (opensTurn) this.warmStartAllowed(member.memberId, Date.now())
    this.bindDeliveredThreads(member, agent.id, notifications)
    this.ctx.logger.info(`agent-team: Team Inbox notice queued for ${scope} cause ${causeText} attempt ${attempt} lane '${sequenced ? 'follow-up turn' : 'next step'}' (${facts}): queued for the Member's next step, not yet read by the model`)
  }

  /**
   * Multi-instance routing (contract v2 §2/§2a): split a seat's unread Threads across its slots.
   * Threads routed to an extra slot are delivered there (spawning it on demand); the subset for
   * slot 0 is returned to the caller's ordinary delivery. A new route is bound durably. With
   * `taskSessions` set to `own`, a new Task Thread prefers an extra slot, so Task work gets its own
   * Session and the home Session keeps DMs and coordination (#92). N=1 is today's behavior: everything
   * stays on slot 0 and nothing is bound.
   */
  private routeToInstances(member: AgentTeamAgentMember, notifications: ReturnType<AgentTeamLedger['notificationFacts']>): ReturnType<AgentTeamLedger['notificationFacts']> {
    const instances = memberInstances(member)
    if (instances <= 1 || notifications.length === 0) return notifications
    const ledger = this.requireLedger()
    const routes = routeThreads(
      notifications.map(entry => entry.item.thread.threadRef),
      instances,
      threadRef => this.routedSlots.get(routeKey(member.memberId, threadRef)) ?? ledger.threadInstanceOf(threadRef, member.memberId),
      slot => this.slotBusy(member.memberId, slot),
      threadRef => this.taskSessions === 'own' && notifications.some(entry => entry.item.thread.threadRef === threadRef && entry.item.thread.taskRef !== undefined),
    )
    const bySlot = new Map<number, ReturnType<AgentTeamLedger['notificationFacts']>[number][]>()
    routes.forEach((route, index) => {
      const entry = notifications[index]!
      bySlot.set(route.slot, [...(bySlot.get(route.slot) ?? []), entry])
      if (route.bind) this.bindInstance(member, entry.item.workspaceId, route.threadRef, route.slot)
    })
    for (const [slot, entries] of bySlot) if (slot !== 0) this.deliverToSlot(member, slot, entries)
    return bySlot.get(0) ?? []
  }

  /** Set the per-seat warm-start limit (contract §4.2); pass `UNLIMITED_WARM_LIMIT` to lift it. */
  configureWarmLimit(limit: WarmLimit): void {
    this.warmLimit = limit
  }

  /** Re-run the seat's delivery once the warm window frees; one timer per seat, so a burst coalesces. */
  private deferWarmDelivery(memberId: AgentTeamMemberId, cause: NotificationCause, sequenced: boolean): void {
    if (this.warmDeferTimers.has(memberId)) return
    const nowMs = Date.now()
    const recent = (this.warmStartsByMember.get(memberId) ?? []).filter(at => at > nowMs - this.warmLimit.windowMs)
    const delay = Math.max(50, (recent[0] ?? nowMs) + this.warmLimit.windowMs - nowMs + 10)
    const timer = setTimeout(() => {
      this.warmDeferTimers.delete(memberId)
      const handle = this.handles.get(memberId)
      if (handle !== undefined) this.notifyMember(handle.agent, cause, sequenced)
    }, delay)
    timer.unref?.()
    this.warmDeferTimers.set(memberId, timer)
  }

  /**
   * Whether this seat may start a warm Turn now (contract §4.2). A warm start inside the
   * window is recorded, and a trigger that arrives while the window is full is coalesced:
   * the caller delivers its facts with the start the seat already owes instead of opening a
   * second warm Turn. Pure policy in `warmDecision`; this only keeps the seat's window state.
   */
  private warmStartAllowed(memberId: AgentTeamMemberId, nowMs: number, options: { readonly record?: boolean } = {}): boolean {
    const recent = (this.warmStartsByMember.get(memberId) ?? []).filter(at => at > nowMs - this.warmLimit.windowMs)
    const decision = warmDecision({ limit: this.warmLimit, nowMs, recentWarmStarts: recent })
    if (options.record === false) return decision.kind === 'start'
    this.warmStartsByMember.set(memberId, decision.kind === 'start' ? [...recent, nowMs] : recent)
    return decision.kind === 'start'
  }

  /** A slot is busy while its turn runs or while it is starting; an absent slot is idle (it spawns on demand). */
  private slotBusy(memberId: AgentTeamMemberId, slot: number): boolean {
    if (slot === 0) {
      const handle = this.handles.get(memberId)
      return handle === undefined || handle.agent.status !== 'idle'
    }
    if (this.slotSpawns.has(slotKey(memberId, slot))) return true
    const handle = this.slotHandles.get(memberId)?.get(slot)
    return handle !== undefined && handle.agent.status !== 'idle'
  }

  /** Record a new route at once in memory, then durably; a failed commit drops the in-memory route so the next wake re-routes. */
  private bindInstance(member: AgentTeamAgentMember, workspaceId: WorkspaceId, threadRef: AgentTeamThreadRef, slot: number): void {
    const key = routeKey(member.memberId, threadRef)
    this.routedSlots.set(key, slot)
    void this.requireLedger().bindThreadInstance({
      requestId: `instance-bound:${member.memberId}:${threadRef}:${randomUUID()}` as AgentTeamRequestId,
      workspaceId, threadRef, slot, boundAt: new Date().toISOString(),
      actor: { kind: 'member', memberId: member.memberId, handle: member.handle },
    }).then(() => {
      this.ctx.logger.info(`agent-team: ${this.memberScope(member.memberId)} Thread '${threadRef}' bound to instance slot ${slot}`)
    }, (error: unknown) => {
      if (this.routedSlots.get(key) === slot) this.routedSlots.delete(key)
      this.ctx.logger.warn(`agent-team: ${this.memberScope(member.memberId)} could not bind Thread '${threadRef}' to instance slot ${slot}: ${failureDetail(error)}; the next wake routes it again`)
    })
  }

  /** Wake one extra slot with only its Threads; an idle slot gets a follow-up turn, a busy one a steer. */
  private deliverToSlot(member: AgentTeamAgentMember, slot: number, notifications: ReturnType<AgentTeamLedger['notificationFacts']>): void {
    const key = slotKey(member.memberId, slot)
    const signature = JSON.stringify(notifications.map(({ item }) => [
      item.thread.threadRef, item.thread.revision, item.unreadCount, item.directCount, item.newestSequence,
    ]))
    if (this.notifiedSlotInbox.get(key) === signature) return
    this.notifiedSlotInbox.set(key, signature)
    const threadRef = notifications[0]?.item.thread.threadRef
    if (threadRef === undefined) this.slotActivityThreads.delete(key)
    else this.slotActivityThreads.set(key, threadRef)
    const notice = `${this.notificationText(notifications, member.memberId)}\n\nYou are instance ${slot} of @${member.handle.replace(/^@/, '')}, a multi-instance seat. Work only on the Thread(s) listed above; your seat's other instances handle the rest of its Inbox. You may write this seat's memory.md yourself; when a write is refused as stale-memory, re-read the current memory.md it returns and re-apply your edit before retrying.`
    const facts = this.notificationIdentity(notifications)
    void this.ensureSlot(member, slot).then(handle => {
      if (handle === undefined) throw new Error('the slot did not start')
      const agent = handle.agent
      const existing = [...agent.inbox.nextStep, ...agent.inbox.nextTurn].find(message => this.isInboxNotice(message))
      if (existing !== undefined) agent.inbox.remove(existing.id)
      // A7b: a Thread this Session has not seen opens with its context, ahead of the notice facts.
      const seeds = this.threadSeeds(agent.id, notifications, notice.length)
      const hint = createUserMessage({
        content: [{ type: 'text', text: [...seeds.map(entry => entry.seed.text), notice].join('\n\n') }],
        source: { kind: AGENT_TEAM_PLUGIN_ID, form: 'notice', summary: INBOX_NOTICE_SUMMARY },
      })
      if (agent.status === 'idle') agent.followup(hint)
      else agent.steer(hint)
      const delivered = this.seededSlotThreads.get(agent.id) ?? new Set<AgentTeamThreadRef>()
      for (const entry of notifications) delivered.add(entry.item.thread.threadRef)
      this.seededSlotThreads.set(agent.id, delivered)
      for (const { threadRef, seed } of seeds) {
        // Refs and counts only: a seed's Message bodies never reach the log.
        this.ctx.logger.info(`agent-team: ${this.memberScope(member.memberId, agent.id)} instance slot ${slot} seeded Thread '${threadRef}' from ${seed.generation === undefined ? 'no summary' : `summary generation ${seed.generation}`} + ${seed.messageRefs.length} Message(s) [${seed.messageRefs.join(', ')}], ${seed.omitted} not shown`)
      }
      this.bindDeliveredThreads(member, agent.id, notifications)
      this.slotRecorder(member.memberId, slot).noteDelivered(member.memberId, notifications.map(entry => entry.item.thread.threadRef))
      this.ctx.logger.info(`agent-team: Team Inbox notice queued for ${this.memberScope(member.memberId, agent.id)} instance slot ${slot} (${facts}): not yet read by the model`)
    }).catch((error: unknown) => {
      this.notifiedSlotInbox.delete(key)
      this.ctx.logger.warn(`agent-team: Team Inbox notice delivery failed for ${this.memberScope(member.memberId)} instance slot ${slot} (${facts}): ${failureDetail(error)}; the binding stands and the next fact touching this Thread retries it`)
    })
  }

  /**
   * A7b: the context block for each notified Thread this slot Session has not been delivered yet: the
   * latest summary (else the anchor) and the newest Messages before the slot's unread batch, which
   * the notice and the slot's own read carry. Seeds share what the notice leaves of its 32 KiB cap.
   * Slot 0 is the long-lived home Session; its cold-restart seed is A6, not this.
   */
  private threadSeeds(sessionId: SessionId, notifications: ReturnType<AgentTeamLedger['notificationFacts']>, noticeLength: number): readonly { readonly threadRef: AgentTeamThreadRef; readonly seed: ThreadSeed }[] {
    const ledger = this.requireLedger()
    const seeded = this.seededSlotThreads.get(sessionId)
    const line = (message: AgentTeamMessage): SummaryMessageLine => ({
      messageRef: message.messageRef,
      sender: message.sender === AGENT_TEAM_HUMAN_MEMBER_ID ? 'human' : ledger.getMember(message.sender)?.handle ?? message.sender,
      body: this.boundedNotificationBody(message.body),
    })
    let characters = 32 * 1024 - noticeLength
    const seeds: { readonly threadRef: AgentTeamThreadRef; readonly seed: ThreadSeed }[] = []
    for (const { item, facts } of notifications) {
      const threadRef = item.thread.threadRef
      if (seeded?.has(threadRef) === true) continue
      const unread = facts.filter(entry => entry.unread).map(entry => entry.fact.sequence)
      const before = unread.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...unread)
      const summary = ledger.latestThreadSummary(threadRef)
      const messages = ledger.threadMessagesAfter(threadRef, summary?.coversThroughSequence ?? 0).filter(message => message.sequence < before)
      const anchor = summary === undefined ? messages[0] : undefined
      const seed = buildThreadSeed({
        threadRef,
        summary: summary === undefined ? undefined : { generation: summary.generation, text: summary.text, coversThroughSequence: summary.coversThroughSequence },
        anchor: anchor === undefined ? undefined : line(anchor),
        earlier: (anchor === undefined ? messages : messages.slice(1)).map(line),
      }, { tokens: THREAD_SEED_TOKEN_BUDGET, characters: characters - 2 })
      if (seed === undefined) continue
      characters -= seed.text.length + 2
      seeds.push({ threadRef, seed })
    }
    return seeds
  }

  /** The live Agent behind one extra slot, spawned once on demand (contract v2 §2a: lazy, respawned after an idle end). */
  private ensureSlot(member: AgentTeamAgentMember, slot: number): Promise<AgentHandle | undefined> {
    const live = this.slotHandles.get(member.memberId)?.get(slot)
    if (live !== undefined) return Promise.resolve(live)
    const key = slotKey(member.memberId, slot)
    const inFlight = this.slotSpawns.get(key)
    if (inFlight !== undefined) return inFlight
    const spawn = (async () => {
      const created = await this.spawnSlotAgent(member, slot)
      const current = this.requireLedger().getMember(member.memberId)
      // The seat was suspended, removed, shrunk or shut down while the slot started: never publish it.
      if (!this.accepting || current === undefined || current.state !== 'enabled' || slot >= memberInstances(current) || !this.handles.has(member.memberId)) {
        await created.handle.dispose()
        return undefined
      }
      const slots = this.slotHandles.get(member.memberId) ?? new Map<number, AgentHandle>()
      slots.set(slot, created.handle)
      this.slotHandles.set(member.memberId, slots)
      this.slotBySessionId.set(created.handle.agent.id, { memberId: member.memberId, slot })
      this.slotSelections.set(key, created.selection)
      this.ctx.logger.info(`agent-team: ${this.memberScope(member.memberId, created.handle.agent.id)} instance slot ${slot} started`)
      this.emitMemberPresenceChanged(current)
      return created.handle
    })().finally(() => { this.slotSpawns.delete(key) })
    this.slotSpawns.set(key, spawn)
    return spawn
  }

  /**
   * Create one extra-slot Agent with a fresh Session: the seat's preset, tool policy and model,
   * and the shared seat-memory revision lock every slot writes under (task-16). Extra slots carry
   * no context rollover or pressure management: they are short Thread sessions, and slot 0 keeps
   * the seat's full lifecycle.
   */
  private async spawnSlotAgent(member: AgentTeamAgentMember, slot: number): Promise<{ readonly handle: AgentHandle; readonly selection: SeatModelRef }> {
    const workspace = this.requireWorkspace(member.workspaceId)
    const current = member.model ?? this.ctx.agentDefaultModel.currentSelection()
    const selection: SeatModelRef = { current }
    const memoryDirectory = memberMemoryDirectoryPath(member)
    const sessionId = SessionId(`agent-team-${randomUUID()}`)
    const setup = async (agentCtx: Context, agent: Agent) => {
      try {
        await this.ctx.agentPresets.mount(agentCtx, member.presetId)
        this.memberRuntime.applySlotToolPolicy(agentCtx, member)
        this.validateMemberPreset(agentCtx, member)
      } catch (error) {
        throw new PresetCompositionError(error instanceof Error ? error.message : String(error), { cause: error })
      }
      installModelSelection(agentCtx)
      agent.model.select(selection.current)
      // Task-16 memory rule: every slot, including slot 0, writes seat memory under the
      // per-seat revision lock; the host no longer refuses a slot for being not slot 0.
      this.installSeatMemoryLock(agentCtx, agent, memoryDirectory)
      return { commit: () => { setSandboxMode(agent.session, 'danger-full-access') } }
    }
    const handle = await this.ctx.agents.create({
      sessionId,
      meta: { cwd: workspace.path, agentPreset: member.presetId },
      agentOptions: { provider: current.provider, model: current.model },
      setup,
    })
    await workspace.attachSession(sessionId)
    try {
      this.ctx.get('sessionTitle')?.rename(handle.agent.session, `${member.handle} #${slot}`)
    } catch {
      // A composition without the title service runs the slot identically.
    }
    return { handle, selection }
  }

  /** The live slot behind a Session id, or undefined when the Session is not a current extra slot. */
  private liveSlotOf(sessionId: SessionId): { readonly memberId: AgentTeamMemberId; readonly slot: number; readonly handle: AgentHandle } | undefined {
    const entry = this.slotBySessionId.get(sessionId)
    if (entry === undefined) return undefined
    const handle = this.slotHandles.get(entry.memberId)?.get(entry.slot)
    if (handle === undefined || handle.agent.id !== sessionId) return undefined
    return { ...entry, handle }
  }

  /**
   * Extra-slot session events: the slot's Turns are recorded under the seat (D6 session history and
   * reply stats include slot work), an errored Turn posts the turn-failure notice on its Threads, and
   * the slot's activity line follows them (contract v2 §3, D6).
   */
  private onSlotSessionEvent(sessionId: SessionId, event: SessionEvent): void {
    const live = this.liveSlotOf(sessionId)
    if (live === undefined) return
    this.slotRecorder(live.memberId, live.slot).onSessionEvent(live.memberId, sessionId, event)
    this.activityFeed.onSessionEvent(live.memberId, event, live.slot)
  }

  /**
   * A failed extra slot ends its running Turn's activity, and forgets its last notice so the next fact on
   * its Threads delivers again instead of deduping into silence. The Turn's failure notice comes from the
   * slot's recorder on its errored `turn/end`. The seat itself is never marked failed (§2): presence reads
   * the slot's error from its own Agent.
   */
  private onSlotError(agent: Agent): void {
    const live = this.liveSlotOf(agent.id)
    if (live === undefined) return
    this.notifiedSlotInbox.delete(slotKey(live.memberId, live.slot))
    this.slotErrors.add(slotKey(live.memberId, live.slot))
    this.ctx.logger.warn(`agent-team: ${this.memberScope(live.memberId, agent.id)} instance slot ${live.slot} reported an error; the seat stays available and the slot's Threads redeliver on their next fact`)
    this.slotActivityThreads.delete(slotKey(live.memberId, live.slot))
    this.activityFeed.onAgentError(live.memberId, live.slot)
    const member = this.requireLedger().getMember(live.memberId)
    if (member !== undefined) this.emitMemberPresenceChanged(member)
  }

  /** Extra-slot status changes: presence follows them, and an idle slot ends after SLOT_IDLE_END_MS. */
  private onSlotStatus(agent: Agent, status: string): void {
    const entry = this.slotBySessionId.get(agent.id)
    if (entry === undefined || this.slotHandles.get(entry.memberId)?.get(entry.slot)?.agent !== agent) return
    const key = slotKey(entry.memberId, entry.slot)
    const timer = this.slotIdleTimers.get(key)
    if (timer !== undefined) clearTimeout(timer)
    this.slotIdleTimers.delete(key)
    if (status === 'running') this.slotErrors.delete(key)
    if (status === 'idle') {
      this.slotActivityThreads.delete(key)
      this.activityFeed.onAgentIdle(entry.memberId, entry.slot)
      const next = setTimeout(() => { void this.endSlot(entry.memberId, entry.slot) }, SLOT_IDLE_END_MS)
      next.unref?.()
      this.slotIdleTimers.set(key, next)
    }
    const member = this.requireLedger().getMember(entry.memberId)
    if (member !== undefined) this.emitMemberPresenceChanged(member)
  }

  /**
   * End one idle extra slot (contract v2 §2a). Its Thread bindings stay: the next message in a
   * bound Thread respawns the slot with a fresh Session. A running slot is never ended.
   */
  private async endSlot(memberId: AgentTeamMemberId, slot: number): Promise<boolean> {
    const key = slotKey(memberId, slot)
    const handle = this.slotHandles.get(memberId)?.get(slot)
    if (handle === undefined || handle.agent.status !== 'idle') return false
    const timer = this.slotIdleTimers.get(key)
    if (timer !== undefined) clearTimeout(timer)
    this.slotIdleTimers.delete(key)
    this.slotHandles.get(memberId)?.delete(slot)
    this.slotBySessionId.delete(handle.agent.id)
    this.seededSlotThreads.delete(handle.agent.id)
    this.slotSelections.delete(key)
    this.notifiedSlotInbox.delete(key)
    this.slotActivityThreads.delete(key)
    this.slotErrors.delete(key)
    this.activityFeed.onAgentIdle(memberId, slot)
    await handle.dispose()
    this.ctx.logger.info(`agent-team: ${this.memberScope(memberId, handle.agent.id)} instance slot ${slot} ended while idle; its Thread bindings stay`)
    const member = this.requireLedger().getMember(memberId)
    if (member !== undefined) this.emitMemberPresenceChanged(member)
    return true
  }

  /** Dispose every extra slot of one seat (suspend, removal, shutdown). */
  private async disposeSlots(memberId: AgentTeamMemberId): Promise<void> {
    const slots = this.slotHandles.get(memberId)
    this.slotHandles.delete(memberId)
    if (slots === undefined) return
    for (const [slot, handle] of slots) {
      const key = slotKey(memberId, slot)
      const timer = this.slotIdleTimers.get(key)
      if (timer !== undefined) clearTimeout(timer)
      this.slotIdleTimers.delete(key)
      this.slotBySessionId.delete(handle.agent.id)
      this.seededSlotThreads.delete(handle.agent.id)
      this.slotSelections.delete(key)
      this.notifiedSlotInbox.delete(key)
      this.slotActivityThreads.delete(key)
      this.slotErrors.delete(key)
      this.activityFeed.onAgentIdle(memberId, slot)
    }
    await Promise.all([...slots.values()].map(handle => handle.dispose()))
  }

  /** Per-slot status (contract v2 §3): length N, slot order; slot 0 mirrors the seat's own presence. */
  private instanceStatuses(member: AgentTeamAgentMember, seatPresence: AgentTeamAgentMemberStatus['presence']): readonly AgentTeamMemberInstanceStatus[] {
    const instances = memberInstances(member)
    const threadsBySlot = new Map<number, AgentTeamThreadRef[]>()
    if (this.ledger !== undefined) {
      for (const [threadRef, slot] of this.ledger.threadInstancesOf(member.memberId)) threadsBySlot.set(slot, [...(threadsBySlot.get(slot) ?? []), threadRef])
    }
    return Object.freeze(Array.from({ length: instances }, (_, slot): AgentTeamMemberInstanceStatus => {
      const threadRefs = Object.freeze(threadsBySlot.get(slot) ?? [])
      if (slot === 0) {
        const live = seatPresence !== 'unavailable' && this.handles.has(member.memberId)
        return Object.freeze({ slot, ...(live ? { sessionId: member.sessionId } : {}), presence: seatPresence, threadRefs })
      }
      const handle = member.state === 'enabled' ? this.slotHandles.get(member.memberId)?.get(slot) : undefined
      if (handle === undefined) return Object.freeze({ slot, presence: 'unavailable' as const, threadRefs })
      const presence = handle.agent.status === 'running' ? 'working' as const : this.slotErrors.has(slotKey(member.memberId, slot)) ? 'error' as const : 'available' as const
      return Object.freeze({ slot, sessionId: handle.agent.id, presence, threadRefs })
    }))
  }

  /**
   * One line per automatic-recovery state change — the family it classified,
   * the consecutive occurrence that counts, the wait it armed, the wakeup that
   * fired, the stand-down at the limit, and why tracking ended. Each is
   * reported once per change, so the automatic path stays explainable without
   * turning on debug output, and no stop is silent: not a canceled wakeup, not
   * a stand-down, and not a wake whose target is gone.
   */
  private reportRecovery(fact: RecoveryFact): void {
    const scope = this.memberScope(fact.memberId)
    if (fact.kind === 'scheduled') {
      this.ctx.logger.info(`agent-team: automatic recovery scheduled for ${scope} errorKind '${fact.errorKind}' occurrence ${fact.consecutiveFailures}/${fact.maxConsecutiveErrors} wait ${fact.delayMs}ms`)
      return
    }
    if (fact.kind === 'woke') {
      this.ctx.logger.debug(`agent-team: automatic recovery wait elapsed for ${scope} after ${fact.consecutiveFailures} consecutive recoverable error(s): attempting the automatic continuation`)
      return
    }
    if (fact.kind === 'stood-down') {
      this.ctx.logger.warn(`agent-team: automatic recovery stood down for ${scope} after ${fact.consecutiveFailures}/${fact.maxConsecutiveErrors} consecutive '${fact.errorKind}' errors: leaving the Member in error for the operator, with no further automatic wakeup until a clean turn or a manual recovery`)
      return
    }
    this.ctx.logger.info(`agent-team: automatic recovery cleared for ${scope} reason '${fact.reason}' after ${fact.consecutiveFailures} consecutive recoverable error(s) with ${fact.pendingWakes} pending wakeup(s)${fact.stoodDown ? ', stood down' : ''}${fact.detail === undefined ? '' : `: ${fact.detail}`}`)
  }

  private isInboxNotice(message: UserMessage): boolean {
    const source = message.source
    return isAgentTeamSource(source)
      && source.form === 'notice' && source.summary === INBOX_NOTICE_SUMMARY
  }

  private isRecoveryNotice(message: UserMessage): boolean {
    const source = message.source
    return isAgentTeamSource(source)
      && source.form === 'notice' && source.summary === RECOVERY_NOTICE_SUMMARY
  }

  private notificationText(notifications: ReturnType<AgentTeamLedger['notificationFacts']>, readerId?: AgentTeamMemberId): string {
    const maxCharacters = 32 * 1024
    const sections: string[] = ['Team Inbox has unread work.']
    let characterCount = sections[0]!.length
    let detailedFactCount = 0
    let omitted = notifications.length > 8
    const append = (section: string): boolean => {
      if (characterCount + section.length + 2 > maxCharacters) {
        omitted = true
        return false
      }
      sections.push(section)
      characterCount += section.length + 2
      return true
    }
    for (const { item, facts } of notifications.slice(0, 8)) {
      if (!append(`Workspace: ${item.workspaceId}\nChannel: ${item.channelRef}`)) break
      for (const { fact, direct } of facts) {
        if (detailedFactCount >= 20) {
          omitted = true
          break
        }
        if (direct && fact.kind === 'message') {
          const sender = fact.message.sender === AGENT_TEAM_HUMAN_MEMBER_ID
            ? 'human' : this.requireLedger().getMember(fact.message.sender)?.handle ?? fact.message.sender
          const detail = ['Direct Team mention', `Occurred at: ${formatTeamTimestamp(fact.occurredAt)}`, `From: ${sender}`, `Channel: ${item.channelRef}`,
            ...(item.task === undefined ? [] : [`Task: ${item.task.taskRef}`]),
            `Thread: ${item.thread.threadRef}`, `Message ref: ${fact.message.messageRef}`,
            ...(fact.message.replyToMessageRef === undefined ? [] : [`Replies to: ${fact.message.replyToMessageRef}`]),
            `Message: ${this.boundedNotificationBody(fact.message.body)}`].join('\n')
          if (append(detail)) detailedFactCount += 1
        } else if (fact.kind === 'activity') {
          const detail = `${this.activityNotification(fact.activity, readerId)}\nOccurred at: ${formatTeamTimestamp(fact.occurredAt)}\nThread: ${item.thread.threadRef}`
          if (append(detail)) detailedFactCount += 1
        }
      }
      const ordinary = facts.filter(entry => entry.fact.kind === 'message' && !entry.direct)
      if (ordinary.length > 0) {
        const route = item.task === undefined ? `Thread ${item.thread.threadRef}` : `Task ${item.task.taskRef}`
        append(`${route}: ${ordinary.length} unread update${ordinary.length === 1 ? '' : 's'} · newest at ${formatTeamTimestamp(ordinary.at(-1)!.fact.occurredAt)}.`)
      }
    }
    if (omitted) sections.push('More unread work remains in team_inbox; the automatic context is bounded.')
    sections.push('Use team_thread read with the relevant workspace and threadRef before acting or replying. Use team_inbox only when you need to triage the remaining Threads.')
    return sections.join('\n\n')
  }

  private boundedNotificationBody(body: string): string {
    const limit = 8 * 1024
    return body.length <= limit ? body : `${body.slice(0, limit)}\n[Message body truncated; use team_thread read for the full Message.]`
  }

  private activityNotification(activity: AgentTeamActivity, readerId?: AgentTeamMemberId): string {
    const actor = activity.actor === AGENT_TEAM_HUMAN_MEMBER_ID
      ? 'human' : this.requireLedger().getMember(activity.actor)?.handle ?? activity.actor
    // An acceptance concludes the reader's own Claims in two ways: a Claim
    // already finished before the accept was accepted (its work stands), and
    // a still-open Claim the accept completed atomically (no further work is
    // needed). Both must be said plainly, or the owner keeps working on a
    // done Task or never learns its contribution was accepted.
    if (activity.kind === 'accept' && activity.actor === AGENT_TEAM_HUMAN_MEMBER_ID && readerId !== undefined) {
      const acceptedOwn = (activity.acceptedClaimRefs ?? []).filter(claimRef => this.requireLedger().getClaim(claimRef)?.owner === readerId)
      const completedOwn = (activity.completedClaimRefs ?? []).filter(claimRef => this.requireLedger().getClaim(claimRef)?.owner === readerId)
      // The early-accept-only reader holds no finished Claim: every own Claim
      // was completed atomically, so the "finished Claim" clause's ref list
      // would be empty. Render the completed semantics alone instead of a
      // sentence with a dangling empty list.
      const finishedOwn = acceptedOwn.filter(claimRef => !completedOwn.includes(claimRef))
      if (completedOwn.length > 0 && finishedOwn.length > 0) {
        return `Team Task update\n${actor} accepted Task ${activity.taskRef}. Your Claim ${completedOwn.join(', ')} was completed with the acceptance, and your finished Claim ${finishedOwn.join(', ')} was accepted. No further work is needed.`
      }
      if (completedOwn.length > 0) {
        return `Team Task update\n${actor} accepted Task ${activity.taskRef} and your open Claim ${completedOwn.join(', ')} was completed with it. No further work is needed.`
      }
      if (acceptedOwn.length > 0) {
        return `Team Task update\n${actor} accepted Task ${activity.taskRef}; your finished Claim ${acceptedOwn.join(', ')} was accepted. No further work is needed.`
      }
    }
    if (activity.kind === 'claim' || activity.kind === 'done' || activity.kind === 'release') {
      return `Team Task update\n${actor} ${activity.kind} Claim ${activity.claimRef} on Task ${activity.taskRef}.`
    }
    if (activity.kind === 'claims_released') {
      return `Team Task update\n${actor}'s Claims ${activity.claimRefs.join(', ')} were released on Task ${activity.taskRef}.`
    }
    if (activity.kind === 'promote') {
      return `Team Task update\n${actor} created Task ${activity.taskRef} from Thread ${activity.threadRef}; it is open for claims.`
    }
    if (activity.kind === 'assign') {
      const assignee = activity.assignee === undefined ? undefined : this.requireLedger().getMember(activity.assignee)?.handle ?? activity.assignee
      return readerId !== undefined && activity.assignee === readerId
        ? `Team Task update\n${actor} assigned Task ${activity.taskRef} to you. Read Thread ${activity.threadRef} and claim the Task when you start the work.`
        : `Team Task update\n${actor} assigned Task ${activity.taskRef} to ${assignee ?? 'a Member'}.`
    }
    if (activity.kind === 'patch') {
      return `Team Task update\n${actor} updated the properties of Task ${activity.taskRef}.`
    }
    const released = 'releasedClaimRefs' in activity && activity.releasedClaimRefs !== undefined && activity.releasedClaimRefs.length > 0
      ? ` Released Claims: ${activity.releasedClaimRefs.join(', ')}.` : ''
    return `Team Task update\n${actor} ${activity.kind} Task ${activity.taskRef}.${released}`
  }

  /** Dispose one live Member Session and drop its per-Member runtime state. */
  private async disposeMemberSession(memberId: AgentTeamMemberId, member: Pick<AgentTeamAgentMember, 'memberId' | 'sessionId'>): Promise<void> {
    this.clearMemberRecoveryState(member)
    await this.disposeSlots(memberId)
    const handle = this.handles.get(memberId)
    if (handle !== undefined) {
      // Disposal cancels the Member's turn and then waits for the Agent to
      // quiesce, session write path included: that is external execution, not
      // the Member's own turn, so it logs under its own stage.
      await this.waitLogged('wait-external', { label: this.memberLabel(memberId), sessionId: member.sessionId },
        'for the Agent to release its Session write path',
        () => handle.dispose())
      this.handles.delete(memberId)
    }
    this.memberBySessionId.delete(member.sessionId)
    this.modelSelections.delete(memberId)
    this.memberRuntime.forgetMember(memberId)
    this.clearMemberFailure(memberId, 'activation')
  }

  private clearMemberRecoveryState(member: Pick<AgentTeamAgentMember, 'memberId' | 'sessionId'>): void {
    this.recovery.stopTracking(member.memberId, 'session-disposed')
    this.clearMemberFailure(member.memberId, 'runtime')
    this.clearMemberNotificationState(member.memberId)
    this.notificationAttempts.delete(member.memberId)
  }

  private clearMemberNotificationState(memberId: AgentTeamMemberId): void {
    this.notifiedInbox.delete(memberId)
  }

  /**
   * Wake waiters for one committed or lifecycle change. Undefined broadcasts
   * to everyone; an empty scope list invalidates nobody because no shared
   * projection changed; otherwise global and matching scoped waiters wake.
   * Presence-only scopes sit outside that: they change no durable projection,
   * so only matching presence waiters wake and the scope-less Inbox
   * subscriptions stay parked.
   *
   * Each woken waiter receives the version of its own scope's domain, so a
   * wake can never hand a projection waiter a presence number or the other way
   * around. Nothing here advances the projection version.
   */
  private emitChanged(scopes?: readonly AgentTeamChangeScope[]): void {
    const touchesProjection = scopes === undefined || scopes.some(scope => scope.kind !== 'presence' && scope.kind !== 'activity')
    const touchesPresence = scopes !== undefined && scopes.some(scope => scope.kind === 'presence')
    const touchesActivity = scopes !== undefined && scopes.some(scope => scope.kind === 'activity')
    if (!touchesProjection && !touchesPresence && !touchesActivity) return
    if (touchesPresence) this.presenceEpoch += 1
    if (touchesActivity) this.activityEpoch += 1
    for (const waiter of this.changeWaiters) {
      const waiterScope = waiter.scope
      if (scopes !== undefined && (waiterScope === undefined ? !touchesProjection : !scopes.some(scope => sameChangeScope(scope, waiterScope)))) continue
      waiter.wake(this.changeVersionOf(waiterScope))
    }
  }

  /**
   * The cursor domain of one scope: presence scopes count process-local edge
   * wakes, every other scope compares against the durable ledger position of
   * the newest shared-projection commit. The two domains are deliberately
   * separate, so a presence edge cannot invalidate a projection subscriber and
   * a private read invalidates no one.
   */
  private changeVersionOf(scope: AgentTeamChangeScope | undefined): number {
    if (scope?.kind === 'presence') return this.presenceEpoch
    if (scope?.kind === 'activity') return this.activityEpoch
    return this.ledger?.projectionSequence() ?? 0
  }

  private validateChangeScope(scope: AgentTeamChangeScope | undefined): AgentTeamChangeScope | undefined {
    if (scope === undefined) return undefined
    const ref = scope.kind === 'workspace' || scope.kind === 'presence' || scope.kind === 'activity' ? scope.workspaceId : scope.kind === 'channel' ? scope.channelRef : scope.threadRef
    if (typeof ref !== 'string' || ref.length === 0) throw new Error(`change scope of kind '${scope.kind}' requires a non-empty ref`)
    return scope
  }

  /** Serialize one Member's lifecycle operations in submission order; a long wait inside one holds only this chain. */
  private enqueueLifecycle<T>(memberId: AgentTeamMemberId, operation: () => Promise<T>): Promise<T> {
    return this.chainLifecycle(this.memberLifecycleTails, memberId, operation)
  }

  /** Serialize lifecycle operations against a Member id that does not exist until the commit answers: concurrent duplicates of one add request. */
  private enqueueAddition<T>(requestId: AgentTeamRequestId, operation: () => Promise<T>): Promise<T> {
    return this.chainLifecycle(this.additionLifecycleTails, requestId, operation)
  }

  private chainLifecycle<K extends string, T>(tails: Map<K, Promise<void>>, key: K, operation: () => Promise<T>): Promise<T> {
    this.requireAccepting()
    const previous = tails.get(key) ?? Promise.resolve()
    const result = previous.then(operation)
    const tail = result.then(() => {}, () => {})
    tails.set(key, tail)
    // Prune settled chains so a removed Member leaves nothing behind; a newer
    // chain on the same key keeps its own entry.
    void tail.then(() => { if (tails.get(key) === tail) tails.delete(key) })
    return result
  }
}
