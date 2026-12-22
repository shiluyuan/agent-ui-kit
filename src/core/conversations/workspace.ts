import { personalMemory, type PersonalMemoryHost, type PersonalMemoryView } from "./memory.js";
import {
  versionHistory,
  type AnswerVersionHost,
  type VersionView,
  type AnswerRevision,
} from "./versions.js";
import { createClientRequestId } from "../actions.js";
import { check, count, id, store, type ReadOptions, type WorkspaceScope } from "./common.js";
import {
  createSessionDirectory,
  type DirectoryHost,
  type DirectoryView,
  type DirectoryFilter,
} from "./directory.js";
import {
  createTurnWindow,
  type FileRevision,
  type PageDirection,
  type WindowView,
  type WindowHost,
} from "./window.js";
import { createSubmission, type SubmissionView, type TurnDraft } from "./submission.js";
import {
  workspaceControls,
  type ControlHost,
  type ControlPersistence,
  type ControlAction,
  type ControlRecord,
} from "./controls.js";
import {
  answerSharing,
  type AnswerShareHost,
  type SharingView,
  type ShareSelection,
} from "./share.js";

export interface ConversationWorkspaceHost
  extends
    DirectoryHost,
    WindowHost,
    ControlHost,
    AnswerShareHost,
    AnswerVersionHost,
    PersonalMemoryHost {}
export interface WorkspaceOptionsForSessions
  extends WorkspaceScope, ReadOptions, ControlPersistence {
  host: ConversationWorkspaceHost;
  /** Enable only after verifying that the host supports personal context. */
  memory?: boolean;
  requestId?: () => string;
  pageSize?: number;
  windowSize?: number;
  filter?: DirectoryFilter;
  /** Optional host-owned local persistence. Grant access only after authorization. */
  readLocal?: (sessionId: string) => SubmissionView | undefined;
  saveLocal?: (sessionId: string, state: Readonly<SubmissionView>) => void;
  /** Only enable queueing where the host supports it. */
  queue?: boolean;
}
export interface ConversationWorkspaceView extends DirectoryView, WindowView, SubmissionView {
  sessionId?: string;
  memory?: Readonly<PersonalMemoryView>;
  versions?: Readonly<VersionView>;
  navigation: number;
  local: boolean;
  drafts: readonly string[];
  controls: readonly ControlRecord[];
  inboxError?: string;
  controlError?: string;
  sharing: Readonly<SharingView>;
  connection: "idle" | "connecting" | "connected" | "disconnected" | "forbidden" | "disposed";
  scrollTop: number;
  localError?: string;
  steering?: string;
}
type TargetedControl = Omit<ControlAction, "sessionId"> & { sessionId?: string };
const no = () => Promise.resolve(false);
const emptyWindow: WindowView = Object.freeze({
  questions: Object.freeze([]),
  searching: false,
  reading: false,
  query: "",
  newer: false,
});
const emptyEditor: SubmissionView = Object.freeze({
  draft: Object.freeze({ text: "" }),
  draftRevision: 0,
});

/** Create one controller per verified workspace/login. Layout changes do not
 * create subscriptions or make the currently executing session the draft target. */
export function createConversationWorkspace(options: WorkspaceOptionsForSessions) {
  const {
    host,
    accountId,
    workspaceId,
    authEpoch,
    requestId = createClientRequestId,
  } = options;
  check(id(accountId) && id(workspaceId) && id(authEpoch));
  let closed = false,
    navigation = 0;
  let sessionId: string | undefined;
  let current: ReturnType<typeof createTurnWindow> | undefined;
  const drafts = new Map<string, ReturnType<typeof createSubmission>>();
  const local = new Set<string>();
  const positions = new Map<string, number>();
  const steering = new Map<string, { text: string; clientRequestId?: string }>();
  function targetKey() {
    const desc = current?.getSnapshot().description;
    return desc?.active && desc.capabilities.steer && desc.expectedTurnId
      ? JSON.stringify([sessionId, desc.active.runId, desc.expectedTurnId])
      : undefined;
  }
  const errors = new Set<string>();
  const settings = {
    ...options,
    onDenied: () => {
      if (closed) return;
      dispose(true);
      options.onDenied?.();
    },
  };
  const directory = createSessionDirectory(settings);
  const activity = workspaceControls({
    ...settings,
    onChange: () => {
      void sync();
    },
  });
  const sharing = answerSharing(settings);
  const history = versionHistory(settings, publish);
  const notes = personalMemory(settings, publish);
  const initial: ConversationWorkspaceView = {
    ...directory.getSnapshot(),
    controls: Object.freeze([]),
    ...emptyEditor,
    ...emptyWindow,
    local: false,
    drafts: Object.freeze([]),
    navigation,
    sharing: sharing.getSnapshot(),
    connection: "idle",
    scrollTop: 0,
  };
  const view = store(initial);
  const editor = () => (sessionId ? drafts.get(sessionId) : undefined);
  const aborted = () => closed || view.getSnapshot().navigation !== navigation;
  function publish() {
    if (closed) return;
    const rows = directory.getSnapshot();
    const window = current?.getSnapshot() ?? emptyWindow;
    const selected = history.get();
    if (
      selected &&
      (!window.description?.capabilities.versions ||
        !window.window?.items.some((x) => x.runId === selected.runId))
    )
      history.clear();
    const active = activity.getSnapshot();
    const destination = targetKey();
    const draft = destination && steering.get(destination);
    if (
      draft &&
      draft.clientRequestId &&
      active.controls.some(
        (item) =>
          item.state === "accepted" &&
          item.input.clientRequestId === draft.clientRequestId &&
          item.input.sessionId === sessionId,
      )
    ) {
      steering.delete(destination!);
    }
    const connected = rows.revision >= 0 || !!window.window;
    const connection =
      rows.error || window.windowError || active.inboxError
        ? "disconnected"
        : connected
          ? "connected"
          : rows.loading || window.reading
            ? "connecting"
            : "idle";
    // Replace, never merge optional fields across session changes.
    view.replace({
      ...initial,
      ...rows,
      memory: notes.get(),
      versions: history.get(),
      ...window,
      ...active,
      ...(editor()?.getSnapshot() ?? emptyEditor),
      drafts: Object.freeze(
        [...local].filter((key) => !rows.sessions.some((row) => row.sessionId === key)),
      ),
      navigation,
      sessionId,
      local: !!sessionId && local.has(sessionId),
      steering: destination ? (steering.get(destination)?.text ?? "") : undefined,
      localError: sessionId && errors.has(sessionId) ? "本机草稿保存失败" : undefined,
      sharing: sharing.getSnapshot(),
      connection,
      scrollTop: sessionId ? (positions.get(sessionId) ?? 0) : 0,
    });
  }
  directory.subscribe(publish);
  activity.subscribe(publish);
  sharing.subscribe(publish);
  if (activity.getSnapshot().controls.length) publish();
  function canResume(runId: string) {
    const state = current?.getSnapshot();
    const { description, delivery } = state ?? {};
    return (
      !closed &&
      !!host.submitTurn &&
      description?.capabilities.resume === true &&
      description.capabilities.send !== false &&
      !description.active &&
      delivery?.runId === runId &&
      delivery.canResume === true &&
      !delivery.unconfirmedTools &&
      !delivery.unavailableResults &&
      delivery.delivery === "partial" &&
      !!state?.window?.items.some((row) => row.runId === runId)
    );
  }
  function ensureDraft(key: string) {
    if (drafts.has(key)) return;
    const draft = createSubmission({
      ...settings,
      sessionId: key,
      initial: options.readLocal?.(key),
      canResume: (runId) => key === sessionId && canResume(runId),
      onAccepted: (receipt) => {
        if (receipt.state === "accepted") local.delete(key);
        if (closed) return;
        publish();
        void directory.sync();
        if (key === sessionId && receipt.state === "accepted") {
          const command = draft.getSnapshot().submission?.input;
          if (command?.revise) {
            history.clear();
            void current?.jump(
              command.revise.kind === "regenerate" ? command.revise.questionId : undefined,
            );
          } else if (command?.resumeRunId) void current?.jump(current.getSnapshot().anchor);
          else void current?.sync();
          void current?.describe();
          void activity.refreshInbox();
        }
      },
    });
    drafts.set(key, draft);
    draft.subscribe(() => {
      if (closed || drafts.get(key) !== draft) return;
      try {
        options.saveLocal?.(key, draft.getSnapshot());
        errors.delete(key);
      } catch {
        errors.add(key);
      }
      if (sessionId === key) publish();
    });
    if (draft.getSnapshot().submission?.state === "unconfirmed") void draft.check();
    if (draft.getSnapshot().queued?.length) void draft.reconcileQueue();
  }
  function choose(key: string, fresh: boolean) {
    if (closed || !id(key)) return no();
    if (
      fresh &&
      (drafts.has(key) || directory.getSnapshot().sessions.some((row) => row.sessionId === key))
    )
      return no();
    ensureDraft(key);
    if (fresh) local.add(key);
    // Invalidate the old window before any of its cleanup listeners can publish.
    history.clear();
    notes.clear();
    const previous = current;
    sessionId = key;
    navigation++;
    current = createTurnWindow({ ...settings, sessionId: key });
    const target = current;
    target.subscribe(() => {
      if (current === target) publish();
    });
    sharing.closeShare();
    previous?.dispose();
    publish();
    return local.has(key)
      ? Promise.resolve(true)
      : Promise.all([target.jump(), target.describe()]).then(([ok]) => ok);
  }
  function newSession(key: string = requestId()) {
    return choose(key, true);
  }
  function versions(runId: string, more = false, expected = navigation) {
    const state = current?.getSnapshot();
    const row = state?.window?.items.find((x) => x.runId === runId);
    if (
      closed ||
      expected !== navigation ||
      !state?.description?.capabilities.versions ||
      row?.ownTurn === false ||
      !row ||
      !sessionId
    )
      return no();
    return history.read(sessionId, row, more);
  }
  function revise(
    runId: string,
    kind: AnswerRevision["kind"],
    text?: string,
    expected = navigation,
  ) {
    const state = current?.getSnapshot();
    const versions = history.get();
    const historical =
      kind === "branch" &&
      versions?.selected === runId &&
      !versions.loading &&
      !versions.error &&
      state?.window?.items.some(
        (item) => item.runId === versions.runId && item.questionId === versions.questionId,
      )
        ? versions.items.find((item) => item.runId === runId)
        : undefined;
    const row = state?.window?.items.find((x) => x.runId === runId) ?? historical;
    const desc = state?.description;
    if (
      closed ||
      expected !== navigation ||
      !sessionId ||
      !host.submitTurn ||
      !row?.version ||
      row.ownTurn === false ||
      !desc?.capabilities[kind] ||
      desc.capabilities.send === false ||
      row.status !== "succeeded" ||
      row.toolCount ||
      row.files?.length ||
      (row.delivery && row.delivery !== "complete") ||
      (kind === "regenerate" && (desc.active || text !== undefined)) ||
      (kind === "branch" && !text?.trim())
    )
      return no();
    const ref = {
      kind,
      sourceSessionId: sessionId,
      questionId: row.questionId,
      runId,
      version: row.version,
    };
    if (kind === "branch") {
      const key = requestId();
      const before = navigation;
      void choose(key, true);
      if (navigation !== before + 1 || key !== sessionId) return no();
    }
    return editor()?.revise(ref, text ?? row.question) ?? no();
  }
  async function update(full: boolean, filter?: DirectoryFilter) {
    if (closed) return false;
    const selected = current;
    const [ok] = await Promise.all([
      full ? directory.refresh(filter) : directory.sync(),
      activity.reconcile().then(() => activity.refreshInbox()),
      editor()?.reconcileQueue(),
    ]);
    if (closed || !ok) return false;
    if (current && current === selected && sessionId && !local.has(sessionId)) {
      const row = directory.getSnapshot().sessions.find((item) => item.sessionId === sessionId);
      // Streaming deltas need not reorder the directory or advance its revision.
      const visible = current.getSnapshot();
      const updates = [
        current.sync(full || (row?.active && !visible.anchor) ? undefined : row?.cursor),
        current.describe(),
      ];
      if (visible.delivery && ["waiting", "ready"].includes(visible.delivery.delivery))
        updates.push(current.delivery(visible.delivery.runId));
      await Promise.all(updates);
    }
    return true;
  }
  function sync() {
    return update(false);
  }
  function edit(patch: Partial<TurnDraft>, expected = navigation) {
    if (expected !== navigation || aborted()) return false;
    return editor()?.edit(patch) ?? false;
  }
  function captureEdit() {
    const target = editor(),
      revision = target?.getSnapshot().draftRevision;
    const original = navigation;
    return (patch: Partial<TurnDraft>) =>
      !closed &&
      original === navigation &&
      target !== undefined &&
      target.edit(patch, revision);
  }
  function control(input: TargetedControl, lookup = false) {
    const key = input.sessionId ?? sessionId;
    if (!key || closed) return no();
    if (
      !lookup &&
      input.type === "cancel" &&
      current?.getSnapshot().description?.capabilities.cancel === false &&
      key === sessionId
    )
      return no();
    if (!lookup && input.type === "steer" && host.describeSession) {
      const desc = current?.getSnapshot().description;
      if (
        key !== sessionId ||
        !desc?.capabilities.steer ||
        desc.active?.runId !== input.runId ||
        !desc.expectedTurnId ||
        desc.expectedTurnId !== input.expectedTurnId
      )
        return no();
    }
    return activity.control({ ...input, sessionId: key }, lookup);
  }
  function markRead(through: number, expected = navigation) {
    const page = current?.getSnapshot().window;
    if (
      !sessionId ||
      !page ||
      expected !== navigation ||
      !count(through) ||
      through > page.through ||
      !page.items.some((item) => item.lastSequence === through)
    )
      return no();
    return directory.markRead(sessionId, through);
  }
  function dispose(denied = false) {
    if (closed) return;
    closed = true;
    current?.dispose();
    current = undefined;
    sessionId = undefined;
    directory.dispose();
    activity.dispose();
    history.dispose();
    notes.dispose();
    sharing.dispose();
    for (const draft of drafts.values()) draft.dispose();
    drafts.clear();
    local.clear();
    positions.clear();
    steering.clear();
    errors.clear();
    view.close({ ...initial, connection: denied ? "forbidden" : "disposed" });
  }
  const features = Object.freeze({
    memory: !!options.memory && !!host.listMemories,
    changeMemory: !!options.memory && !!host.changeMemory,
    versions: !!host.listAnswerVersions,
    send: !!host.submitTurn,
    queue: !!host.submitTurn && (options.queue ?? !!host.describeSession),
    result: !!host.readResult,
    describe: !!host.describeSession,
    delivery: !!host.delivery,
    control: !!host.submitControl,
    check: !!host.getReceipt,
    markRead: !!host.markRead,
    groups: !!host.updateGroup,
    edit: !!host.updateSessionView,
    details: !!host.readRunDetails,
    questions: !!host.listQuestions,
    share: !!host.previewAnswerShare && !!host.createAnswerShare,
    revoke: !!host.revokeShare,
  });
  return Object.freeze({
    getSnapshot: view.getSnapshot,
    subscribe: view.subscribe,
    features,
    inbox: activity.inbox,
    scopeKey: JSON.stringify([accountId, workspaceId, authEpoch]),
    refresh: (filter?: DirectoryFilter) => update(true, filter),
    sync,
    refreshInbox: activity.refreshInbox,
    filter: (filter: DirectoryFilter) => directory.refresh(filter),
    more: directory.more,
    updateSession: directory.updateSession,
    updateGroup: directory.updateGroup,
    select: (key: string) => choose(key, false),
    newSession,
    edit,
    captureEdit,
    markRead,
    rememberScroll: (top: number, expected = navigation) => {
      if (sessionId && expected === navigation && Number.isFinite(top) && top >= 0)
        positions.set(sessionId, top);
    },
    versions,
    revise,
    openMemories: notes.open,
    closeMemories: notes.close,
    changeMemory: notes.save,
    selectVersion: history.select,
    closeVersions() {
      history.clear();
      publish();
    },
    canResume,
    resume: (runId: string, expected = navigation) =>
      expected === navigation && canResume(runId) ? (editor()?.resume(runId) ?? no()) : no(),
    send: () =>
      current?.getSnapshot().description?.capabilities.send === false
        ? no()
        : (editor()?.send() ?? no()),
    queue: () =>
      features.queue &&
      (!features.describe || current?.getSnapshot().description?.capabilities.queue)
        ? (editor()?.send("queue") ?? no())
        : no(),
    check: () => editor()?.check() ?? no(),
    retry: () => editor()?.retry() ?? no(),
    restore: () => editor()?.restore() ?? false,
    checkQueued: (key: string) => editor()?.reconcileQueue(key) ?? no(),
    restoreQueued: (key: string) => editor()?.restoreQueued(key) ?? false,
    editSteering(text: string, expected = navigation) {
      const target = targetKey();
      if (!target || expected !== navigation || closed) return false;
      steering.set(target, { text });
      publish();
      return true;
    },
    steer(expectedTurnId?: string) {
      const target = targetKey();
      const row = target && steering.get(target);
      const desc = current?.getSnapshot().description;
      if (
        !row ||
        !desc?.active ||
        !row.text.trim() ||
        (expectedTurnId !== undefined && desc.expectedTurnId !== expectedTurnId)
      )
        return no();
      const clientRequestId = requestId();
      steering.set(target, { text: row.text, clientRequestId });
      return control({
        type: "steer",
        runId: desc.active.runId,
        expectedTurnId: desc.expectedTurnId,
        text: row.text,
        clientRequestId,
      });
    },
    control,
    checkControl: (input: ControlAction) => control(input, true),
    findQuestions: (query = "", direction?: PageDirection) =>
      current?.findQuestions(query, direction) ?? no(),
    jump: (questionId?: string) => current?.jump(questionId) ?? no(),
    page: (direction: PageDirection) => current?.page(direction) ?? no(),
    details: (runId: string, more?: boolean) => current?.details(runId, more) ?? no(),
    readResult: (runId: string, file: FileRevision) => current?.readResult(runId, file) ?? no(),
    closeResult: () => current?.closeResult(),
    delivery: (runId: string) => current?.delivery(runId) ?? no(),
    collapse: () => current?.collapse(),
    previewShare(input: ShareSelection) {
      const { window, delivery, description } = current?.getSnapshot() ?? {};
      const entry = window?.items.find((item) => item.runId === input.runId);
      const state = delivery?.runId === input.runId ? delivery.delivery : entry?.delivery;
      if (
        !sessionId ||
        !entry ||
        (features.describe && !description?.capabilities.share) ||
        (entry.files &&
          input.files.some(
            (f) =>
              !entry.files?.some(
                (a) => a.resourceId === f.resourceId && a.version === f.version,
              ),
          )) ||
        (state && state !== "complete") ||
        entry.messageId !== input.messageId ||
        entry.version !== input.version ||
        entry.status !== "succeeded"
      )
        return no();
      return sharing.previewShare(sessionId, input);
    },
    share: sharing.share,
    closeShare: sharing.closeShare,
    revokeShare: sharing.revokeShare,
    dispose: () => dispose(),
  });
}
export type ConversationWorkspace = ReturnType<typeof createConversationWorkspace>;
export interface ConversationWorkspaceProps {
  workspace: ConversationWorkspace;
}
