import {
  ACTIVE_STATUSES,
  OPEN_STATUSES,
  type Assignment,
  type AssignmentStatus,
  type AssignmentWithTask,
  type Invite,
  type Store,
  type Task,
  type Worker,
} from "./types";

interface WorkerRow {
  slot: string;
  telegram_id: number;
  username: string | null;
  registered_at: number;
}
interface InviteRow {
  id: number;
  slot: string;
  code_hash: string;
  expires_at: number;
  used_at: number | null;
  created_at: number;
}
interface TaskRow {
  id: number;
  title: string;
  prompt: string;
  deadline_at: number | null;
  created_by: number;
  created_at: number;
  cancelled_at: number | null;
}
interface AssignmentRow {
  id: number;
  task_id: number;
  slot: string;
  status: AssignmentStatus;
  result: string | null;
  created_at: number;
  updated_at: number;
  submitted_at: number | null;
  last_reminded_at: number | null;
  title?: string;
  prompt?: string;
  deadline_at?: number | null;
}

const toWorker = (r: WorkerRow): Worker => ({
  slot: r.slot,
  telegramId: r.telegram_id,
  username: r.username,
  registeredAt: r.registered_at,
});
const toInvite = (r: InviteRow): Invite => ({
  id: r.id,
  slot: r.slot,
  codeHash: r.code_hash,
  expiresAt: r.expires_at,
  usedAt: r.used_at,
  createdAt: r.created_at,
});
const toTask = (r: TaskRow): Task => ({
  id: r.id,
  title: r.title,
  prompt: r.prompt,
  deadlineAt: r.deadline_at,
  createdBy: r.created_by,
  createdAt: r.created_at,
  cancelledAt: r.cancelled_at,
});
const toAssignment = (r: AssignmentRow): Assignment => ({
  id: r.id,
  taskId: r.task_id,
  slot: r.slot,
  status: r.status,
  result: r.result,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  submittedAt: r.submitted_at,
  lastRemindedAt: r.last_reminded_at,
});
const toAssignmentWithTask = (r: AssignmentRow): AssignmentWithTask => ({
  ...toAssignment(r),
  title: r.title ?? "",
  prompt: r.prompt ?? "",
  deadlineAt: r.deadline_at ?? null,
});

const ASSIGNMENT_WITH_TASK_SQL = `
  SELECT a.*, t.title AS title, t.prompt AS prompt, t.deadline_at AS deadline_at
  FROM assignments a JOIN tasks t ON t.id = a.task_id`;

const placeholders = (n: number) => Array.from({ length: n }, () => "?").join(",");

export class D1Store implements Store {
  constructor(private readonly db: D1Database) {}

  async getWorkerBySlot(slot: string): Promise<Worker | null> {
    const row = await this.db
      .prepare("SELECT * FROM workers WHERE slot = ?")
      .bind(slot)
      .first<WorkerRow>();
    return row ? toWorker(row) : null;
  }

  async getWorkerByTelegramId(telegramId: number): Promise<Worker | null> {
    const row = await this.db
      .prepare("SELECT * FROM workers WHERE telegram_id = ?")
      .bind(telegramId)
      .first<WorkerRow>();
    return row ? toWorker(row) : null;
  }

  async listWorkers(): Promise<Worker[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM workers ORDER BY slot")
      .all<WorkerRow>();
    return results.map(toWorker);
  }

  async createWorker(worker: Worker): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO workers (slot, telegram_id, username, registered_at) VALUES (?, ?, ?, ?)",
      )
      .bind(worker.slot, worker.telegramId, worker.username, worker.registeredAt)
      .run();
  }

  async deleteWorker(slot: string): Promise<boolean> {
    const res = await this.db
      .prepare("DELETE FROM workers WHERE slot = ?")
      .bind(slot)
      .run();
    return (res.meta?.changes ?? 0) > 0;
  }

  async createInvite(invite: Omit<Invite, "id">): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO invites (slot, code_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(invite.slot, invite.codeHash, invite.expiresAt, invite.usedAt, invite.createdAt)
      .run();
  }

  async getInviteByHash(codeHash: string): Promise<Invite | null> {
    const row = await this.db
      .prepare("SELECT * FROM invites WHERE code_hash = ?")
      .bind(codeHash)
      .first<InviteRow>();
    return row ? toInvite(row) : null;
  }

  async markInviteUsed(id: number, usedAt: number): Promise<void> {
    await this.db
      .prepare("UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL")
      .bind(usedAt, id)
      .run();
  }

  async createTask(task: Omit<Task, "id">): Promise<number> {
    const res = await this.db
      .prepare(
        "INSERT INTO tasks (title, prompt, deadline_at, created_by, created_at, cancelled_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(task.title, task.prompt, task.deadlineAt, task.createdBy, task.createdAt, task.cancelledAt)
      .run();
    return Number(res.meta.last_row_id);
  }

  async getTask(id: number): Promise<Task | null> {
    const row = await this.db
      .prepare("SELECT * FROM tasks WHERE id = ?")
      .bind(id)
      .first<TaskRow>();
    return row ? toTask(row) : null;
  }

  async cancelTask(id: number, cancelledAt: number): Promise<void> {
    await this.db
      .prepare("UPDATE tasks SET cancelled_at = ? WHERE id = ?")
      .bind(cancelledAt, id)
      .run();
  }

  async createAssignment(assignment: Omit<Assignment, "id">): Promise<number> {
    const res = await this.db
      .prepare(
        `INSERT INTO assignments
           (task_id, slot, status, result, created_at, updated_at, submitted_at, last_reminded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        assignment.taskId,
        assignment.slot,
        assignment.status,
        assignment.result,
        assignment.createdAt,
        assignment.updatedAt,
        assignment.submittedAt,
        assignment.lastRemindedAt,
      )
      .run();
    return Number(res.meta.last_row_id);
  }

  async getAssignment(id: number): Promise<AssignmentWithTask | null> {
    const row = await this.db
      .prepare(`${ASSIGNMENT_WITH_TASK_SQL} WHERE a.id = ?`)
      .bind(id)
      .first<AssignmentRow>();
    return row ? toAssignmentWithTask(row) : null;
  }

  async listAssignmentsBySlot(slot: string): Promise<AssignmentWithTask[]> {
    const { results } = await this.db
      .prepare(`${ASSIGNMENT_WITH_TASK_SQL} WHERE a.slot = ? ORDER BY a.id DESC LIMIT 50`)
      .bind(slot)
      .all<AssignmentRow>();
    return results.map(toAssignmentWithTask);
  }

  async listOpenAssignments(limit: number): Promise<AssignmentWithTask[]> {
    const { results } = await this.db
      .prepare(
        `${ASSIGNMENT_WITH_TASK_SQL}
         WHERE a.status IN (${placeholders(OPEN_STATUSES.length)})
         ORDER BY COALESCE(t.deadline_at, 9223372036854775807), a.id
         LIMIT ?`,
      )
      .bind(...OPEN_STATUSES, limit)
      .all<AssignmentRow>();
    return results.map(toAssignmentWithTask);
  }

  async listAllAssignments(): Promise<AssignmentWithTask[]> {
    const { results } = await this.db
      .prepare(`${ASSIGNMENT_WITH_TASK_SQL} ORDER BY a.id`)
      .all<AssignmentRow>();
    return results.map(toAssignmentWithTask);
  }

  async updateAssignment(
    id: number,
    patch: Partial<
      Pick<Assignment, "status" | "result" | "submittedAt" | "lastRemindedAt">
    >,
    updatedAt: number,
  ): Promise<void> {
    const sets: string[] = ["updated_at = ?"];
    const values: unknown[] = [updatedAt];
    if (patch.status !== undefined) {
      sets.push("status = ?");
      values.push(patch.status);
    }
    if (patch.result !== undefined) {
      sets.push("result = ?");
      values.push(patch.result);
    }
    if (patch.submittedAt !== undefined) {
      sets.push("submitted_at = ?");
      values.push(patch.submittedAt);
    }
    if (patch.lastRemindedAt !== undefined) {
      sets.push("last_reminded_at = ?");
      values.push(patch.lastRemindedAt);
    }
    values.push(id);
    await this.db
      .prepare(`UPDATE assignments SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...values)
      .run();
  }

  async cancelOpenAssignmentsForTask(
    taskId: number,
    updatedAt: number,
  ): Promise<Assignment[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM assignments
         WHERE task_id = ? AND status IN (${placeholders(OPEN_STATUSES.length)})`,
      )
      .bind(taskId, ...OPEN_STATUSES)
      .all<AssignmentRow>();
    await this.db
      .prepare(
        `UPDATE assignments SET status = 'cancelled', updated_at = ?
         WHERE task_id = ? AND status IN (${placeholders(OPEN_STATUSES.length)})`,
      )
      .bind(updatedAt, taskId, ...OPEN_STATUSES)
      .run();
    return results.map(toAssignment);
  }

  async listOverdueAssignments(
    now: number,
    remindedBefore: number,
  ): Promise<AssignmentWithTask[]> {
    const { results } = await this.db
      .prepare(
        `${ASSIGNMENT_WITH_TASK_SQL}
         WHERE t.deadline_at IS NOT NULL AND t.deadline_at < ?
           AND a.status IN (${placeholders(ACTIVE_STATUSES.length)})
           AND (a.last_reminded_at IS NULL OR a.last_reminded_at < ?)
         ORDER BY t.deadline_at, a.id`,
      )
      .bind(now, ...ACTIVE_STATUSES, remindedBefore)
      .all<AssignmentRow>();
    return results.map(toAssignmentWithTask);
  }
}
