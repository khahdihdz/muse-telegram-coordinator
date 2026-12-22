/** Service binding tới worker thống kê (xem wrangler.toml). */
export interface ServiceBinding {
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
}

/** Namespace của Durable Object StatsUpdater (tin thống kê tự cập nhật). */
export interface StatsUpdaterNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): {
    fetch(input: string | Request, init?: RequestInit): Promise<Response>;
  };
}

export interface Env {
  DB: D1Database;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  ADMIN_TELEGRAM_IDS: string;
  // Tùy chọn: ghi đè URL thống kê cho lệnh /online.
  COTYPHU_STATS_URL?: string;
  LAUGAME_STATS_URL?: string;
  // Service binding nội bộ tới hai worker thống kê.
  SIGNALING?: ServiceBinding;
  LAUGAME_STATS?: ServiceBinding;
  // Durable Object tự sửa tin thống kê ghim mỗi 15 phút.
  STATS_UPDATER?: StatsUpdaterNamespace;
}

export type AssignmentStatus =
  | "pending"
  | "accepted"
  | "submitted"
  | "approved"
  | "returned"
  | "error"
  | "cancelled";

export interface Worker {
  slot: string;
  telegramId: number;
  username: string | null;
  registeredAt: number;
}

export interface Invite {
  id: number;
  slot: string;
  codeHash: string;
  expiresAt: number;
  usedAt: number | null;
  createdAt: number;
}

export interface Task {
  id: number;
  title: string;
  prompt: string;
  deadlineAt: number | null;
  createdBy: number;
  createdAt: number;
  cancelledAt: number | null;
}

export interface Assignment {
  id: number;
  taskId: number;
  slot: string;
  status: AssignmentStatus;
  result: string | null;
  createdAt: number;
  updatedAt: number;
  submittedAt: number | null;
  lastRemindedAt: number | null;
}

export interface AssignmentWithTask extends Assignment {
  title: string;
  prompt: string;
  deadlineAt: number | null;
}

/** Trạng thái được coi là việc đang mở (chưa kết thúc). */
export const OPEN_STATUSES: AssignmentStatus[] = [
  "pending",
  "accepted",
  "submitted",
  "returned",
  "error",
];

/** Trạng thái khiến worker được coi là đang bận. */
export const ACTIVE_STATUSES: AssignmentStatus[] = [
  "pending",
  "accepted",
  "returned",
  "error",
];

export interface Store {
  getWorkerBySlot(slot: string): Promise<Worker | null>;
  getWorkerByTelegramId(telegramId: number): Promise<Worker | null>;
  listWorkers(): Promise<Worker[]>;
  createWorker(worker: Worker): Promise<void>;
  deleteWorker(slot: string): Promise<boolean>;

  createInvite(invite: Omit<Invite, "id">): Promise<void>;
  getInviteByHash(codeHash: string): Promise<Invite | null>;
  markInviteUsed(id: number, usedAt: number): Promise<void>;

  createTask(task: Omit<Task, "id">): Promise<number>;
  getTask(id: number): Promise<Task | null>;
  cancelTask(id: number, cancelledAt: number): Promise<void>;

  createAssignment(
    assignment: Omit<Assignment, "id">,
  ): Promise<number>;
  getAssignment(id: number): Promise<AssignmentWithTask | null>;
  listAssignmentsBySlot(slot: string): Promise<AssignmentWithTask[]>;
  listOpenAssignments(limit: number): Promise<AssignmentWithTask[]>;
  listAllAssignments(): Promise<AssignmentWithTask[]>;
  updateAssignment(
    id: number,
    patch: Partial<
      Pick<Assignment, "status" | "result" | "submittedAt" | "lastRemindedAt">
    >,
    updatedAt: number,
  ): Promise<void>;
  cancelOpenAssignmentsForTask(taskId: number, updatedAt: number): Promise<Assignment[]>;
  listOverdueAssignments(now: number, remindedBefore: number): Promise<AssignmentWithTask[]>;
}
