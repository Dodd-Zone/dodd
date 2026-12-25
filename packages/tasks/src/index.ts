// @dodd/tasks — personal tasks (content/tasks/*.md) and the brain dump
// (content/inbox/*.md). One library for every writer: the dashboard API, the
// MCP server, and scripts. Consumed as TypeScript source via tsx.

export {
  STATUSES,
  OWNERS,
  PRIORITIES,
  CLOSED,
  TaskFieldsSchema,
  TaskPatchSchema,
  TaskValidationError,
  WorkerSchema,
  ABSOLUTE_PATH,
} from "./schema.ts";
export type { Task, TaskFields, TaskPatch, TaskStatus, TaskOwner, TaskPriority, TaskWorker } from "./schema.ts";
export {
  openTaskStore,
  taskFromText,
  taskFileData,
  TaskNotFoundError,
  TaskConflictError,
  isOpen,
  isOverdue,
  isDueToday,
  isScheduledNow,
  isReadyForAgent,
  categoryOfTask,
  compareTasks,
  revisionOf,
  slugsNamedBy,
} from "./store.ts";
export { addDays, daysBetween, focusStep, compareFocus, isCalendarDate, dateProblem, CLOSE_DAYS } from "./derive.ts";
export type { TaskStore, TaskStoreOptions, SettingsRemap } from "./store.ts";
export type { MoveKind, TaskMove, TaskNotMoved } from "./settings-moves.ts";
export { taskUsage, unknownProjectLabels, plainReason } from "./task-usage.ts";
export type { TaskUsage, UnknownProject, UnreadSource } from "./task-usage.ts";
export { briefOf, checklistOf, localDate, slugify, splitFrontmatter, joinFrontmatter } from "./format.ts";
export { capturedIn, firstWords, noteTitleIn, captureNote, captureParts, listNotes, readNotes } from "./inbox.ts";
export type { InboxNote } from "./inbox.ts";
export { archiveNote, archivedIdFor, whyNotMoved, InboxNoteNotFoundError, readNote, updateNote, InboxNoteConflictError, InboxNoteInvalidError } from "./inbox.ts";
export type { InboxNoteDoc, InboxNotePatch } from "./inbox.ts";
export type { ArchiveOptions, TrashedNote } from "./inbox.ts";
export { trashNote, trashedNotes, readTrashedNotes, restoreNote, unarchiveNote, findTriaged } from "./inbox.ts";
export { triageNote } from "./triage.ts";
export type { TriageTaskInput, TriageResult } from "./triage.ts";
export { projectChoices, labelChoices, linkChoices } from "./projects.ts";
export type { ProjectChoice, LinkChoice } from "./projects.ts";
export {
  loadTaskSettings,
  saveTaskSettings,
  settingsPath,
  defaultStatus,
  categoryOf,
  findProject,
  projectResolver,
  DEFAULT_SETTINGS,
  CATEGORIES,
  TONES,
  PROJECT_KEY,
  TaskProjectSchema,
  TaskSettingsSchema,
  TaskSettingsInvalidError,
  TaskSettingsConflictError,
  TaskSettingsCommentsError,
} from "./settings.ts";
export { projectManifestError } from "./settings.ts";
export { saveTaskProject } from "./project-entry.ts";
export type { TaskProjectPatch } from "./project-entry.ts";
export type { TaskSettings, LoadedSettings, TaskStatusDef, TaskPriorityDef, TaskProject, TaskCategory } from "./settings.ts";
export {
  dismissSession,
  undismissSession,
  dismissedSessions,
  tasksBySession,
  missionsBySession,
  sessionIdsIn,
  sessionTracking,
  isTracked,
  isSessionId,
} from "./sessions.ts";
export type { SessionRef, SessionTracking } from "./sessions.ts";
export { findSessionLogs, sessionLogHarnesses, sessionContinuityError, NativeHarness, ProviderInstance } from "./session-continuity.ts";
export type { SessionLogMatch } from "./session-continuity.ts";
export {
  askDecision,
  answerDecision,
  answerAndDeliver,
  getDecision,
  listDecisions,
  readDecisions,
  decisionQueueState,
  markDelivered,
  withdrawDecision,
  answersForPrompt,
  DecisionNotFoundError,
  DecisionInputSchema,
  claimAnswer,
  claimWithdrawal,
  answerPreconditionOf,
  shownQuestionDigest,
  taskResolver,
  DecisionConflictError,
  DecisionPartialWriteError,
  DecisionStateError,
  DecisionFilesystemError,
} from "./decisions.ts";
export type { Decision, DecisionInput, DecisionFilter, UnreadDecision, TaskResolver, AskOptions, ClaimOptions } from "./decisions.ts";
export type { ClaimAnswerInput, ClaimWithdrawalInput } from "./decisions.ts";
export { isLockFault, StoreBusyError, withStoreWrite } from "./write-lock.ts";
export { deliverTaskAnswer, deliverPendingTaskAnswers, deliverTaskAnswersFor } from "./task-delivery.ts";
export type { DeliveryResult, DeliveryStatus, DeliveryContext } from "./task-delivery.ts";
export { recordActivity, readActivity, stateDirOf, withActivityActor, enterRequest } from "./activity.ts";
export * from "./feed.ts";
export type { ActivityEvent, ActivityQuery } from "./activity.ts";
export { buildBrief, activeMissions, BRIEF_MAX_CHARS, BRIEF_EXTRAS_MAX, BRIEF_EXTRA_LINE_MAX } from "./brief.ts";
export type { BriefInput, BriefJob, BriefMission, BriefNextAction } from "./brief.ts";
export { presenceNextActions, workspaceFingerprint, BRIEF_WORKSPACE_HEADER } from "./brief-next.ts";
export {
  WORK_SCOPES,
  SCOPE_DEFS,
  UNFILED_PARAM,
  storedProject,
  inProject,
  projectKeyOfChoices,
  isWorkScope,
  inScope,
  selectScope,
  countScope,
  scopeHref,
  projectCounts,
  workCounts,
  isOpenQuestion,
  selectOpenQuestions,
} from "./selectors.ts";
export type { WorkScope, WorkTask, WorkCounts, ProjectKeyOf } from "./selectors.ts";
export { unreadAnswersLine, withSavedNextActions } from "./brief-next.ts";
export { addComment, listComments, CommentInvalidError } from "./comments.ts";
export type { TaskComment, CommentAuthor, CommentInput } from "./comments.ts";
