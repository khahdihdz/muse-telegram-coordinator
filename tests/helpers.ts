import { Coordinator } from "../src/coordinator";
import { TelegramClient, type TelegramUpdate } from "../src/telegram";
import {
  ACTIVE_STATUSES,
  OPEN_STATUSES,
  type Assignment,
  type AssignmentWithTask,
  type Invite,
  type Store,
  type Task,
  type Worker,
} from "../src/types";

export class MemoryStore implements Store {
  workers = new Map<string, Worker>();
  invites: Invite[] = [];
  tasks = new Map<number, Task>();
  assignments = new Map<number, Assignment>();
  private nextInviteId = 1;
  private nextTaskId = 1;
  private nextAssignmentId = 1;

  async getWorkerBySlot(slot: string) {
    return this.workers.get(slot) ?? null;
  }
  async getWorkerByTelegramId(telegramId: number) {
    return [...this.workers.values()].find((w) => w.telegramId === telegramId) ?? null;
  }
  async listWorkers() {
    return [...this.workers.values()].sort((a, b) => a.slot.localeCompare(b.slot));
  }
  async createWorker(worker: Worker) {
    if (this.workers.has(worker.slot)) throw new Error("slot taken");
    if ([...this.workers.values()].some((w) => w.telegramId === worker.telegramId))
      throw new Error("telegram id taken");
    this.workers.set(worker.slot, worker);
  }
  async deleteWorker(slot: string) {
    return this.workers.delete(slot);
  }
  async createInvite(invite: Omit<Invite, "id">) {
    this.invites.push({ ...invite, id: this.nextInviteId++ });
  }
  async getInviteByHash(codeHash: string) {
    return this.invites.find((i) => i.codeHash === codeHash) ?? null;
  }
  async markInviteUsed(id: number, usedAt: number) {
    const invite = this.invites.find((i) => i.id === id);
    if (invite && invite.usedAt === null) invite.usedAt = usedAt;
  }
  async createTask(task: Omit<Task, "id">) {
    const id = this.nextTaskId++;
    this.tasks.set(id, { ...task, id });
    return id;
  }
  async getTask(id: number) {
    return this.tasks.get(id) ?? null;
  }
  async cancelTask(id: number, cancelledAt: number) {
    const task = this.tasks.get(id);
    if (task) task.cancelledAt = cancelledAt;
  }
  async createAssignment(assignment: Omit<Assignment, "id">) {
    const id = this.nextAssignmentId++;
    this.assignments.set(id, { ...assignment, id });
    return id;
  }
  private withTask(a: Assignment): AssignmentWithTask {
    const task = this.tasks.get(a.taskId);
    return {
      ...a,
      title: task?.title ?? "",
      prompt: task?.prompt ?? "",
      deadlineAt: task?.deadlineAt ?? null,
    };
  }
  async getAssignment(id: number) {
    const a = this.assignments.get(id);
    return a ? this.withTask(a) : null;
  }
  async listAssignmentsBySlot(slot: string) {
    return [...this.assignments.values()]
      .filter((a) => a.slot === slot)
      .sort((a, b) => b.id - a.id)
      .map((a) => this.withTask(a));
  }
  async listOpenAssignments(limit: number) {
    return [...this.assignments.values()]
      .filter((a) => OPEN_STATUSES.includes(a.status))
      .sort((a, b) => a.id - b.id)
      .slice(0, limit)
      .map((a) => this.withTask(a));
  }
  async listAllAssignments() {
    return [...this.assignments.values()]
      .sort((a, b) => a.id - b.id)
      .map((a) => this.withTask(a));
  }
  async updateAssignment(
    id: number,
    patch: Partial<Pick<Assignment, "status" | "result" | "submittedAt" | "lastRemindedAt">>,
    updatedAt: number,
  ) {
    const a = this.assignments.get(id);
    if (!a) return;
    Object.assign(a, patch, { updatedAt });
  }
  async cancelOpenAssignmentsForTask(taskId: number, updatedAt: number) {
    const open = [...this.assignments.values()].filter(
      (a) => a.taskId === taskId && OPEN_STATUSES.includes(a.status),
    );
    for (const a of open) {
      a.status = "cancelled";
      a.updatedAt = updatedAt;
    }
    return open;
  }
  async listOverdueAssignments(now: number, remindedBefore: number) {
    return [...this.assignments.values()]
      .filter((a) => {
        const task = this.tasks.get(a.taskId);
        return (
          task?.deadlineAt != null &&
          task.deadlineAt < now &&
          ACTIVE_STATUSES.includes(a.status) &&
          (a.lastRemindedAt === null || a.lastRemindedAt < remindedBefore)
        );
      })
      .map((a) => this.withTask(a));
  }
}

export interface SentMessage {
  chatId: number;
  text: string;
  buttons?: { text: string; callback_data: string }[][];
}

export function makeHarness(
  adminIds = [999],
  options?: {
    statsFetch?: typeof fetch;
    statsUpdater?: import("../src/types").StatsUpdaterNamespace;
  },
) {
  const store = new MemoryStore();
  const sent: SentMessage[] = [];
  const callbackAnswers: string[] = [];
  let now = 1_700_000_000_000;

  const fakeFetch = async (_url: string, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? "{}"));
    if (payload.chat_id !== undefined) {
      sent.push({
        chatId: payload.chat_id,
        text: payload.text,
        buttons: payload.reply_markup?.inline_keyboard,
      });
    }
    if (payload.callback_query_id !== undefined) {
      callbackAnswers.push(payload.text ?? "");
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const tg = new TelegramClient("TEST_TOKEN", fakeFetch as typeof fetch);
  const coordinator = new Coordinator(store, tg, {
    adminIds,
    now: () => now,
    statsFetch: options?.statsFetch,
    statsUpdater: options?.statsUpdater,
  });

  let updateId = 1;
  const send = (userId: number, text: string, username?: string) =>
    coordinator.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: updateId,
        from: { id: userId, username },
        chat: { id: userId, type: "private" },
        text,
      },
    } satisfies TelegramUpdate);

  const callback = (userId: number, data: string) =>
    coordinator.handleUpdate({
      update_id: updateId++,
      callback_query: {
        id: `cb-${updateId}`,
        from: { id: userId },
        message: { message_id: 1, chat: { id: userId, type: "private" } },
        data,
      },
    } satisfies TelegramUpdate);

  return {
    store,
    sent,
    callbackAnswers,
    coordinator,
    send,
    callback,
    setNow: (v: number) => (now = v),
    getNow: () => now,
    lastTo: (chatId: number) => [...sent].reverse().find((m) => m.chatId === chatId),
  };
}
