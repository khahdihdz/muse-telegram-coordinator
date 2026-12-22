import {
  STATUS_LABELS,
  chooseAutoWorker,
  escapeHtml,
  formatDeadline,
  generateInviteCode,
  hashInviteCode,
  isBusy,
  splitText,
} from "./logic";
import {
  ALL_SLOTS,
  TASK_USAGE,
  parseAdminIds,
  parseCommand,
  parseSlot,
  parseTaskCommand,
} from "./parse";
import {
  DEFAULT_STATS_URLS,
  buildOnlineReport,
  makeStatsFetch,
  type StatsBindings,
  type StatsUrls,
} from "./stats";
import { STATS_UPDATER_NAME } from "./stats-updater";
import type { InlineButton, TelegramClient, TelegramUpdate, TelegramUser } from "./telegram";
import {
  OPEN_STATUSES,
  type AssignmentStatus,
  type AssignmentWithTask,
  type StatsUpdaterNamespace,
  type Store,
} from "./types";

const INVITE_TTL_MS = 24 * 3_600_000;
const REMIND_INTERVAL_MS = 6 * 3_600_000;
/** Giới hạn tin nhắn Telegram là 4096 ký tự; chừa biên cho thẻ HTML. */
const MAX_MESSAGE_LEN = 3800;

const HELP_TEXT = [
  "<b>Bot điều phối 20 Muse</b>",
  "",
  "<b>Worker:</b>",
  "/register &lt;mã mời&gt; — gắn tài khoản Telegram vào slot được mời",
  "/mytasks — xem việc của mình",
  "/submit &lt;mã việc&gt; &lt;link hoặc kết quả&gt; — nộp kết quả",
  "/id — xem Telegram ID của bạn",
  "",
  "<b>Admin:</b>",
  "/invite &lt;1-20&gt; — tạo mã mời một lần (hết hạn 24 giờ)",
  "/unlink muse-01 — gỡ worker khỏi slot",
  "/workers — xem đủ 20 slot",
  "/task &lt;muse-01|auto|all&gt; [24h|3d] | &lt;tiêu đề&gt; | &lt;prompt&gt; — giao việc",
  "/status — tổng hợp trạng thái",
  "/queue — việc đang mở",
  "/remind &lt;mã việc&gt; — nhắc worker thủ công",
  "/cancel &lt;mã task&gt; — hủy task",
  "/online — thống kê online Cờ Tỷ Phú 3D + Lẩu Game, bật tự sửa tin ghim 15 phút/lần (alias /thongke)",
  "/tatthongke — tắt tự động cập nhật thống kê",
].join("\n");

export interface CoordinatorOptions {
  adminIds: number[];
  now?: () => number;
  statsFetch?: typeof fetch;
  statsUrls?: StatsUrls;
  statsUpdater?: StatsUpdaterNamespace;
}

export class Coordinator {
  private readonly adminIds: number[];
  private readonly now: () => number;
  private readonly statsFetch: typeof fetch;
  private readonly statsUrls: StatsUrls;
  private readonly statsUpdater?: StatsUpdaterNamespace;

  constructor(
    private readonly store: Store,
    private readonly tg: TelegramClient,
    options: CoordinatorOptions,
  ) {
    this.adminIds = options.adminIds;
    this.now = options.now ?? (() => Date.now());
    // Không gán thẳng `fetch`: gọi qua thuộc tính object trên Workers dễ
    // lỗi "Illegal invocation" (xem telegram.ts).
    this.statsFetch = options.statsFetch ?? ((input, init) => fetch(input, init));
    this.statsUrls = options.statsUrls ?? DEFAULT_STATS_URLS;
    this.statsUpdater = options.statsUpdater;
  }

  static fromEnv(
    store: Store,
    tg: TelegramClient,
    adminIdsRaw: string | undefined,
    statsEnv?: {
      COTYPHU_STATS_URL?: string;
      LAUGAME_STATS_URL?: string;
      STATS_UPDATER?: StatsUpdaterNamespace;
    } & StatsBindings,
  ): Coordinator {
    return new Coordinator(store, tg, {
      adminIds: parseAdminIds(adminIdsRaw),
      // Ưu tiên service binding nội bộ; không có thì fetch URL công khai.
      statsFetch: makeStatsFetch(statsEnv),
      statsUrls: {
        cotyphu: statsEnv?.COTYPHU_STATS_URL || DEFAULT_STATS_URLS.cotyphu,
        laugame: statsEnv?.LAUGAME_STATS_URL || DEFAULT_STATS_URLS.laugame,
      },
      statsUpdater: statsEnv?.STATS_UPDATER,
    });
  }

  private isAdmin(userId: number): boolean {
    return this.adminIds.includes(userId);
  }

  async handleUpdate(update: TelegramUpdate): Promise<void> {
    if (update.callback_query) {
      await this.handleCallback(update.callback_query);
      return;
    }
    const message = update.message;
    if (!message?.from || !message.text) return;
    const parsed = parseCommand(message.text);
    if (!parsed) {
      await this.tg.sendMessage(
        message.chat.id,
        "Bot chỉ nhận lệnh. Gửi /help để xem danh sách lệnh.",
      );
      return;
    }
    const { command, rest } = parsed;
    const chatId = message.chat.id;
    const user = message.from;

    switch (command) {
      case "start":
      case "help":
        await this.tg.sendMessage(chatId, HELP_TEXT);
        return;
      case "id":
        await this.tg.sendMessage(chatId, `Telegram ID của bạn: <code>${user.id}</code>`);
        return;
      case "register":
        await this.cmdRegister(chatId, user, rest);
        return;
      case "mytasks":
        await this.cmdMyTasks(chatId, user);
        return;
      case "submit":
        await this.cmdSubmit(chatId, user, rest);
        return;
      case "invite":
      case "unlink":
      case "workers":
      case "task":
      case "status":
      case "queue":
      case "cancel":
      case "remind":
      case "online":
      case "thongke":
      case "tatthongke":
        if (!this.isAdmin(user.id)) {
          await this.tg.sendMessage(chatId, "⛔ Lệnh này chỉ dành cho admin.");
          return;
        }
        await this.handleAdminCommand(command, chatId, user, rest);
        return;
      default:
        await this.tg.sendMessage(chatId, "Lệnh không tồn tại. Gửi /help để xem danh sách lệnh.");
    }
  }

  private async handleAdminCommand(
    command: string,
    chatId: number,
    user: TelegramUser,
    rest: string,
  ): Promise<void> {
    switch (command) {
      case "invite":
        return this.cmdInvite(chatId, rest);
      case "unlink":
        return this.cmdUnlink(chatId, rest);
      case "workers":
        return this.cmdWorkers(chatId);
      case "task":
        return this.cmdTask(chatId, user, rest);
      case "status":
        return this.cmdStatus(chatId);
      case "queue":
        return this.cmdQueue(chatId);
      case "cancel":
        return this.cmdCancel(chatId, rest);
      case "remind":
        return this.cmdRemind(chatId, rest);
      case "online":
      case "thongke":
        return this.cmdOnline(chatId);
      case "tatthongke":
        return this.cmdStopStats(chatId);
    }
  }

  // ---------- Worker commands ----------

  private async cmdRegister(chatId: number, user: TelegramUser, rest: string): Promise<void> {
    const code = rest.trim();
    if (!code) {
      await this.tg.sendMessage(chatId, "Cú pháp: /register <mã mời>\nVí dụ: /register ABCD-EFGH-JK");
      return;
    }
    const existing = await this.store.getWorkerByTelegramId(user.id);
    if (existing) {
      await this.tg.sendMessage(
        chatId,
        `Bạn đã gắn với slot <b>${existing.slot}</b> rồi. Muốn đổi slot, nhờ admin /unlink ${existing.slot} trước.`,
      );
      return;
    }
    const invite = await this.store.getInviteByHash(await hashInviteCode(code));
    if (!invite) {
      await this.tg.sendMessage(chatId, "❌ Mã mời không đúng.");
      return;
    }
    if (invite.usedAt !== null) {
      await this.tg.sendMessage(chatId, "❌ Mã mời đã được dùng rồi. Nhờ admin tạo mã mới bằng /invite.");
      return;
    }
    if (invite.expiresAt < this.now()) {
      await this.tg.sendMessage(chatId, "❌ Mã mời đã hết hạn (24 giờ). Nhờ admin tạo mã mới bằng /invite.");
      return;
    }
    const occupant = await this.store.getWorkerBySlot(invite.slot);
    if (occupant) {
      await this.tg.sendMessage(
        chatId,
        `❌ Slot ${invite.slot} đã có người đăng ký. Nhờ admin kiểm tra bằng /workers.`,
      );
      return;
    }
    try {
      await this.store.createWorker({
        slot: invite.slot,
        telegramId: user.id,
        username: user.username ?? null,
        registeredAt: this.now(),
      });
    } catch {
      await this.tg.sendMessage(chatId, "❌ Đăng ký thất bại do trùng slot hoặc trùng tài khoản. Nhờ admin kiểm tra /workers.");
      return;
    }
    await this.store.markInviteUsed(invite.id, this.now());
    await this.tg.sendMessage(
      chatId,
      `✅ Đã gắn bạn vào slot <b>${invite.slot}</b>.\nKhi có việc, bot sẽ gửi prompt tại đây. Bạn sao chép prompt dán vào Muse của mình, làm xong nộp bằng /submit <mã việc> <kết quả>.`,
    );
    await this.notifyAdmins(`🆕 Slot <b>${invite.slot}</b> đã đăng ký (${escapeHtml(user.username ? "@" + user.username : String(user.id))}).`);

    // Gửi các việc đang chờ của slot này (vd giao bằng /task all trước khi đăng ký).
    const waiting = (await this.store.listAssignmentsBySlot(invite.slot))
      .filter((a) => a.status === "pending" || a.status === "returned" || a.status === "error")
      .sort((a, b) => a.id - b.id);
    for (const assignment of waiting) {
      await this.sendAssignmentToWorker(user.id, assignment);
    }
  }

  private async cmdMyTasks(chatId: number, user: TelegramUser): Promise<void> {
    const worker = await this.store.getWorkerByTelegramId(user.id);
    if (!worker) {
      await this.tg.sendMessage(chatId, "Bạn chưa đăng ký slot nào. Dùng /register <mã mời> trước.");
      return;
    }
    const mine = (await this.store.listAssignmentsBySlot(worker.slot)).filter((a) =>
      OPEN_STATUSES.includes(a.status),
    );
    if (mine.length === 0) {
      await this.tg.sendMessage(chatId, `Slot <b>${worker.slot}</b> hiện không có việc đang mở. 🎉`);
      return;
    }
    const lines = [`<b>Việc đang mở của ${worker.slot}:</b>`];
    for (const a of mine) {
      lines.push(
        `#${a.id} [${STATUS_LABELS[a.status]}] ${escapeHtml(a.title)} — deadline: ${formatDeadline(a.deadlineAt)}`,
      );
    }
    lines.push("", "Nộp kết quả: /submit <mã việc> <link hoặc nội dung>");
    await this.tg.sendMessage(chatId, lines.join("\n"));
  }

  private async cmdSubmit(chatId: number, user: TelegramUser, rest: string): Promise<void> {
    const m = /^(\d+)\s+([\s\S]+)$/.exec(rest.trim());
    if (!m) {
      await this.tg.sendMessage(chatId, "Cú pháp: /submit <mã việc> <link hoặc nội dung kết quả>\nVí dụ: /submit 12 https://...");
      return;
    }
    const assignmentId = Number(m[1]);
    const result = m[2].trim();
    const worker = await this.store.getWorkerByTelegramId(user.id);
    if (!worker) {
      await this.tg.sendMessage(chatId, "Bạn chưa đăng ký slot nào. Dùng /register <mã mời> trước.");
      return;
    }
    const assignment = await this.store.getAssignment(assignmentId);
    if (!assignment) {
      await this.tg.sendMessage(chatId, `❌ Không tìm thấy việc #${assignmentId}.`);
      return;
    }
    if (assignment.slot !== worker.slot) {
      await this.tg.sendMessage(chatId, `⛔ Việc #${assignmentId} thuộc slot ${assignment.slot}, không phải ${worker.slot}.`);
      return;
    }
    const submittable: AssignmentStatus[] = ["pending", "accepted", "returned", "error"];
    if (!submittable.includes(assignment.status)) {
      await this.tg.sendMessage(
        chatId,
        `Việc #${assignmentId} đang ở trạng thái "${STATUS_LABELS[assignment.status]}", không nộp được.`,
      );
      return;
    }
    await this.store.updateAssignment(
      assignmentId,
      { status: "submitted", result, submittedAt: this.now() },
      this.now(),
    );
    await this.tg.sendMessage(chatId, `✅ Đã nộp việc #${assignmentId}, đang chờ admin duyệt.`);
    const preview = result.length > 1000 ? result.slice(0, 1000) + "…" : result;
    await this.notifyAdmins(
      `📥 <b>${worker.slot}</b> nộp việc #${assignmentId}: ${escapeHtml(assignment.title)}\nKết quả: ${escapeHtml(preview)}`,
      [[
        { text: "✅ Duyệt", callback_data: `approve:${assignmentId}` },
        { text: "↩️ Trả lại", callback_data: `return:${assignmentId}` },
      ]],
    );
  }

  // ---------- Admin commands ----------

  private async cmdInvite(chatId: number, rest: string): Promise<void> {
    const slot = parseSlot(rest.trim());
    if (!slot) {
      await this.tg.sendMessage(chatId, "Cú pháp: /invite <1-20>\nVí dụ: /invite 3");
      return;
    }
    const occupant = await this.store.getWorkerBySlot(slot);
    if (occupant) {
      await this.tg.sendMessage(
        chatId,
        `Slot ${slot} đã có người đăng ký (${escapeHtml(occupant.username ? "@" + occupant.username : String(occupant.telegramId))}). Gỡ bằng /unlink ${slot} trước nếu muốn mời người khác.`,
      );
      return;
    }
    const code = generateInviteCode();
    await this.store.createInvite({
      slot,
      codeHash: await hashInviteCode(code),
      expiresAt: this.now() + INVITE_TTL_MS,
      usedAt: null,
      createdAt: this.now(),
    });
    await this.tg.sendMessage(
      chatId,
      `Mã mời cho slot <b>${slot}</b> (dùng một lần, hết hạn sau 24 giờ):\n<code>${code}</code>\nGửi mã này cho người phụ trách ${slot}; họ nhắn bot: /register ${code}`,
    );
  }

  private async cmdUnlink(chatId: number, rest: string): Promise<void> {
    const slot = parseSlot(rest.trim());
    if (!slot) {
      await this.tg.sendMessage(chatId, "Cú pháp: /unlink muse-01");
      return;
    }
    const removed = await this.store.deleteWorker(slot);
    await this.tg.sendMessage(
      chatId,
      removed
        ? `Đã gỡ worker khỏi slot ${slot}. Các việc của slot vẫn giữ nguyên cho người đăng ký sau.`
        : `Slot ${slot} chưa có ai đăng ký.`,
    );
  }

  private async cmdWorkers(chatId: number): Promise<void> {
    const [workers, assignments] = await Promise.all([
      this.store.listWorkers(),
      this.store.listAllAssignments(),
    ]);
    const bySlot = new Map(workers.map((w) => [w.slot, w]));
    const lines = ["<b>20 slot Muse:</b>"];
    for (const slot of ALL_SLOTS) {
      const worker = bySlot.get(slot);
      if (!worker) {
        lines.push(`${slot}: ⚪ chưa đăng ký`);
      } else {
        const busy = isBusy(slot, assignments);
        const name = worker.username ? "@" + escapeHtml(worker.username) : String(worker.telegramId);
        lines.push(`${slot}: ${busy ? "🔴 đang bận" : "🟢 rảnh"} — ${name}`);
      }
    }
    await this.tg.sendMessage(chatId, lines.join("\n"));
  }

  private async cmdTask(chatId: number, user: TelegramUser, rest: string): Promise<void> {
    const parsed = parseTaskCommand(rest);
    if (!parsed.ok) {
      await this.tg.sendMessage(chatId, `❌ ${escapeHtml(parsed.error)}`);
      return;
    }
    const { target, deadlineMs, title, prompt } = parsed.value;

    let slots: string[];
    if (target.kind === "slot") {
      slots = [target.slot];
    } else if (target.kind === "all") {
      slots = [...ALL_SLOTS];
    } else {
      const [workers, assignments] = await Promise.all([
        this.store.listWorkers(),
        this.store.listAllAssignments(),
      ]);
      const chosen = chooseAutoWorker(workers, assignments);
      if (!chosen) {
        await this.tg.sendMessage(
          chatId,
          "❌ Chưa có worker nào đăng ký nên không giao auto được. Tạo mã mời bằng /invite <1-20> trước, hoặc giao thẳng cho một slot.",
        );
        return;
      }
      slots = [chosen];
    }

    const now = this.now();
    const taskId = await this.store.createTask({
      title,
      prompt,
      deadlineAt: deadlineMs === null ? null : now + deadlineMs,
      createdBy: user.id,
      createdAt: now,
      cancelledAt: null,
    });

    const created: { slot: string; assignmentId: number; notified: boolean }[] = [];
    for (const slot of slots) {
      const assignmentId = await this.store.createAssignment({
        taskId,
        slot,
        status: "pending",
        result: null,
        createdAt: now,
        updatedAt: now,
        submittedAt: null,
        lastRemindedAt: null,
      });
      const worker = await this.store.getWorkerBySlot(slot);
      let notified = false;
      if (worker) {
        const assignment = await this.store.getAssignment(assignmentId);
        if (assignment) {
          await this.sendAssignmentToWorker(worker.telegramId, assignment);
          notified = true;
        }
      }
      created.push({ slot, assignmentId, notified });
    }

    if (target.kind === "all") {
      const notifiedCount = created.filter((c) => c.notified).length;
      await this.tg.sendMessage(
        chatId,
        `✅ Đã tạo task #${taskId} "${escapeHtml(title)}" cho cả 20 slot.\nĐã gửi ngay cho ${notifiedCount} slot đã đăng ký; ${20 - notifiedCount} slot chưa đăng ký sẽ nhận việc khi đăng ký xong.\nDeadline: ${formatDeadline(deadlineMs === null ? null : now + deadlineMs)}`,
      );
    } else {
      const c = created[0];
      await this.tg.sendMessage(
        chatId,
        `✅ Đã giao việc #${c.assignmentId} (task #${taskId}) "${escapeHtml(title)}" cho <b>${c.slot}</b>.` +
          (c.notified
            ? " Đã gửi prompt cho worker."
            : " Slot này chưa đăng ký; việc sẽ được gửi khi worker đăng ký xong.") +
          `\nDeadline: ${formatDeadline(deadlineMs === null ? null : now + deadlineMs)}`,
      );
    }
  }

  private async cmdStatus(chatId: number): Promise<void> {
    const [workers, assignments] = await Promise.all([
      this.store.listWorkers(),
      this.store.listAllAssignments(),
    ]);
    const counts = new Map<AssignmentStatus, number>();
    for (const a of assignments) counts.set(a.status, (counts.get(a.status) ?? 0) + 1);
    const busySlots = workers.filter((w) => isBusy(w.slot, assignments)).length;
    const lines = [
      "<b>Tổng hợp trạng thái</b>",
      `Worker đã đăng ký: ${workers.length}/20 (🟢 rảnh ${workers.length - busySlots}, 🔴 bận ${busySlots}, ⚪ chưa đăng ký ${20 - workers.length})`,
      "",
      "<b>Việc theo trạng thái:</b>",
    ];
    const order: AssignmentStatus[] = [
      "pending",
      "accepted",
      "submitted",
      "returned",
      "error",
      "approved",
      "cancelled",
    ];
    for (const status of order) {
      lines.push(`${STATUS_LABELS[status]}: ${counts.get(status) ?? 0}`);
    }
    await this.tg.sendMessage(chatId, lines.join("\n"));
  }

  private async cmdQueue(chatId: number): Promise<void> {
    const open = await this.store.listOpenAssignments(50);
    if (open.length === 0) {
      await this.tg.sendMessage(chatId, "Không có việc nào đang mở. 🎉");
      return;
    }
    const lines = ["<b>Việc đang mở</b> (tối đa 50, deadline gần nhất trước):"];
    for (const a of open) {
      lines.push(
        `#${a.id} [${STATUS_LABELS[a.status]}] ${a.slot} — ${escapeHtml(a.title)} — deadline: ${formatDeadline(a.deadlineAt)}`,
      );
    }
    for (const chunk of splitText(lines.join("\n"), MAX_MESSAGE_LEN)) {
      await this.tg.sendMessage(chatId, chunk);
    }
  }

  private async cmdCancel(chatId: number, rest: string): Promise<void> {
    const taskId = Number(rest.trim());
    if (!Number.isInteger(taskId) || taskId <= 0) {
      await this.tg.sendMessage(chatId, "Cú pháp: /cancel <mã task>\nVí dụ: /cancel 5");
      return;
    }
    const task = await this.store.getTask(taskId);
    if (!task) {
      await this.tg.sendMessage(chatId, `❌ Không tìm thấy task #${taskId}.`);
      return;
    }
    const cancelled = await this.store.cancelOpenAssignmentsForTask(taskId, this.now());
    await this.store.cancelTask(taskId, this.now());
    for (const a of cancelled) {
      const worker = await this.store.getWorkerBySlot(a.slot);
      if (worker) {
        await this.tg.sendMessage(
          worker.telegramId,
          `🚫 Việc #${a.id} "${escapeHtml(task.title)}" đã bị admin hủy.`,
        );
      }
    }
    await this.tg.sendMessage(
      chatId,
      `Đã hủy task #${taskId} "${escapeHtml(task.title)}": ${cancelled.length} việc đang mở chuyển sang đã hủy. Việc đã duyệt được giữ nguyên.`,
    );
  }

  private async cmdRemind(chatId: number, rest: string): Promise<void> {
    const assignmentId = Number(rest.trim());
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
      await this.tg.sendMessage(chatId, "Cú pháp: /remind <mã việc>\nVí dụ: /remind 12");
      return;
    }
    const assignment = await this.store.getAssignment(assignmentId);
    if (!assignment) {
      await this.tg.sendMessage(chatId, `❌ Không tìm thấy việc #${assignmentId}.`);
      return;
    }
    if (!OPEN_STATUSES.includes(assignment.status)) {
      await this.tg.sendMessage(chatId, `Việc #${assignmentId} đã kết thúc (${STATUS_LABELS[assignment.status]}), không cần nhắc.`);
      return;
    }
    const worker = await this.store.getWorkerBySlot(assignment.slot);
    if (!worker) {
      await this.tg.sendMessage(chatId, `Slot ${assignment.slot} chưa đăng ký nên chưa nhắc được. Việc sẽ được gửi khi worker đăng ký.`);
      return;
    }
    await this.tg.sendMessage(
      worker.telegramId,
      `⏰ Nhắc việc #${assignment.id}: ${escapeHtml(assignment.title)}\nTrạng thái: ${STATUS_LABELS[assignment.status]} — deadline: ${formatDeadline(assignment.deadlineAt)}\nXem lại prompt bằng /mytasks, nộp kết quả bằng /submit ${assignment.id} <kết quả>.`,
    );
    await this.store.updateAssignment(assignmentId, { lastRemindedAt: this.now() }, this.now());
    await this.tg.sendMessage(chatId, `Đã nhắc ${assignment.slot} về việc #${assignmentId}.`);
  }

  private statsUpdaterStub() {
    if (!this.statsUpdater) return null;
    return this.statsUpdater.get(this.statsUpdater.idFromName(STATS_UPDATER_NAME));
  }

  private async cmdOnline(chatId: number): Promise<void> {
    const stub = this.statsUpdaterStub();
    if (stub) {
      try {
        // Bật tự cập nhật: tạo/sửa tin ghim ngay + hẹn alarm 15 phút/lần.
        const res = await stub.fetch("https://stats-updater/ensure", { method: "POST" });
        const body = (await res.json().catch(() => null)) as {
          ok?: boolean;
          state?: { messageId?: number | null; pinned?: boolean };
        } | null;
        if (res.ok && body?.ok && body.state?.messageId) {
          await this.tg.sendMessage(
            chatId,
            body.state.pinned
              ? "📊 Đã bật tự động cập nhật thống kê: tin ghim ở trên sẽ tự sửa số liệu mỗi 15 phút. Gửi /tatthongke để tắt."
              : "📊 Đã bật tự động cập nhật thống kê mỗi 15 phút (bot chưa ghim được tin, anh ghim tay giúp em tin thống kê mới nhất nhé). Gửi /tatthongke để tắt.",
          );
          return;
        }
        console.error("cmdOnline: StatsUpdater ensure không tạo được tin", res.status);
      } catch (err) {
        console.error(
          `cmdOnline: StatsUpdater ensure lỗi: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // Updater lỗi: vẫn trả báo cáo trực tiếp như cũ.
    }
    const report = await buildOnlineReport(this.statsFetch, this.statsUrls);
    await this.tg.sendMessage(chatId, report);
  }

  private async cmdStopStats(chatId: number): Promise<void> {
    const stub = this.statsUpdaterStub();
    if (!stub) {
      await this.tg.sendMessage(chatId, "⚠️ Tự động cập nhật thống kê chưa được cấu hình.");
      return;
    }
    try {
      const res = await stub.fetch("https://stats-updater/stop", { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await this.tg.sendMessage(
        chatId,
        "🛑 Đã tắt tự động cập nhật thống kê. Tin ghim giữ nguyên số liệu lần cuối; gửi /online để bật lại.",
      );
    } catch (err) {
      console.error(
        `cmdStopStats lỗi: ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.tg.sendMessage(chatId, "⚠️ Tắt tự động cập nhật thất bại, anh thử lại sau nhé.");
    }
  }

  // ---------- Callbacks ----------

  private async handleCallback(
    callback: NonNullable<TelegramUpdate["callback_query"]>,
  ): Promise<void> {
    const chatId = callback.message?.chat.id ?? callback.from.id;
    const m = /^(accept|error|approve|return):(\d+)$/.exec(callback.data ?? "");
    if (!m) {
      await this.tg.answerCallback(callback.id, "Nút không hợp lệ.");
      return;
    }
    const action = m[1];
    const assignmentId = Number(m[2]);
    const assignment = await this.store.getAssignment(assignmentId);
    if (!assignment) {
      await this.tg.answerCallback(callback.id, "Không tìm thấy việc.");
      return;
    }

    if (action === "accept" || action === "error") {
      const worker = await this.store.getWorkerByTelegramId(callback.from.id);
      if (!worker || worker.slot !== assignment.slot) {
        await this.tg.answerCallback(callback.id, "⛔ Việc này không thuộc slot của bạn.");
        return;
      }
      if (action === "accept") {
        if (assignment.status !== "pending" && assignment.status !== "returned" && assignment.status !== "error") {
          await this.tg.answerCallback(callback.id, `Việc đang ở trạng thái "${STATUS_LABELS[assignment.status]}".`);
          return;
        }
        await this.store.updateAssignment(assignmentId, { status: "accepted" }, this.now());
        await this.tg.answerCallback(callback.id, "Đã nhận việc.");
        await this.tg.sendMessage(
          chatId,
          `▶️ Đã nhận việc #${assignmentId}. Sao chép prompt ở trên dán vào Muse của bạn, xong nộp bằng /submit ${assignmentId} <kết quả>.`,
        );
      } else {
        if (!OPEN_STATUSES.includes(assignment.status) || assignment.status === "submitted") {
          await this.tg.answerCallback(callback.id, `Việc đang ở trạng thái "${STATUS_LABELS[assignment.status]}".`);
          return;
        }
        await this.store.updateAssignment(assignmentId, { status: "error" }, this.now());
        await this.tg.answerCallback(callback.id, "Đã báo lỗi cho admin.");
        await this.tg.sendMessage(chatId, `⚠️ Đã báo lỗi việc #${assignmentId}. Admin sẽ xem và hỗ trợ.`);
        await this.notifyAdmins(
          `⚠️ <b>${assignment.slot}</b> báo lỗi việc #${assignmentId}: ${escapeHtml(assignment.title)}`,
        );
      }
      return;
    }

    // approve / return: chỉ admin
    if (!this.isAdmin(callback.from.id)) {
      await this.tg.answerCallback(callback.id, "⛔ Chỉ admin mới duyệt/trả việc được.");
      return;
    }
    if (assignment.status !== "submitted") {
      await this.tg.answerCallback(callback.id, `Việc đang ở trạng thái "${STATUS_LABELS[assignment.status]}", không duyệt/trả được.`);
      return;
    }
    const worker = await this.store.getWorkerBySlot(assignment.slot);
    if (action === "approve") {
      await this.store.updateAssignment(assignmentId, { status: "approved" }, this.now());
      await this.tg.answerCallback(callback.id, "Đã duyệt.");
      await this.tg.sendMessage(chatId, `✅ Đã duyệt việc #${assignmentId} của ${assignment.slot}.`);
      if (worker) {
        await this.tg.sendMessage(worker.telegramId, `✅ Việc #${assignmentId} "${escapeHtml(assignment.title)}" đã được duyệt. Cảm ơn bạn!`);
      }
    } else {
      await this.store.updateAssignment(assignmentId, { status: "returned" }, this.now());
      await this.tg.answerCallback(callback.id, "Đã trả lại.");
      await this.tg.sendMessage(chatId, `↩️ Đã trả lại việc #${assignmentId} cho ${assignment.slot} làm lại.`);
      if (worker) {
        await this.tg.sendMessage(
          worker.telegramId,
          `↩️ Việc #${assignmentId} "${escapeHtml(assignment.title)}" bị trả lại. Vui lòng làm lại và nộp bằng /submit ${assignmentId} <kết quả mới>.`,
        );
      }
    }
  }

  // ---------- Cron ----------

  async runCron(): Promise<void> {
    const now = this.now();
    const overdue = await this.store.listOverdueAssignments(now, now - REMIND_INTERVAL_MS);
    for (const assignment of overdue) {
      const worker = await this.store.getWorkerBySlot(assignment.slot);
      if (worker) {
        await this.tg.sendMessage(
          worker.telegramId,
          `⏰ Việc #${assignment.id} "${escapeHtml(assignment.title)}" đã quá deadline (${formatDeadline(assignment.deadlineAt)}).\nTrạng thái: ${STATUS_LABELS[assignment.status]}. Nộp kết quả bằng /submit ${assignment.id} <kết quả>.`,
        );
      }
      await this.store.updateAssignment(assignment.id, { lastRemindedAt: now }, now);
    }
    if (overdue.length > 0) {
      const lines = [`⏰ <b>${overdue.length} việc quá deadline</b> vừa được nhắc:`];
      for (const a of overdue) {
        lines.push(`#${a.id} ${a.slot} — ${escapeHtml(a.title)} — deadline: ${formatDeadline(a.deadlineAt)}`);
      }
      await this.notifyAdmins(lines.join("\n"));
    }
  }

  // ---------- Helpers ----------

  private async sendAssignmentToWorker(
    telegramId: number,
    assignment: AssignmentWithTask,
  ): Promise<void> {
    const header = [
      `📌 <b>Việc mới #${assignment.id}</b> cho ${assignment.slot}`,
      `Tiêu đề: ${escapeHtml(assignment.title)}`,
      `Deadline: ${formatDeadline(assignment.deadlineAt)}`,
      "",
      "Sao chép prompt dưới đây dán vào Muse của bạn:",
    ].join("\n");
    const buttons: InlineButton[][] = [[
      { text: "▶️ Nhận việc", callback_data: `accept:${assignment.id}` },
      { text: "⚠️ Báo lỗi", callback_data: `error:${assignment.id}` },
    ]];
    // Chừa chỗ cho header + thẻ <pre> ở tin đầu tiên.
    const firstChunkBudget = Math.max(500, MAX_MESSAGE_LEN - header.length - 20);
    const chunks = splitPrompt(assignment.prompt, firstChunkBudget, MAX_MESSAGE_LEN - 20);
    for (let i = 0; i < chunks.length; i++) {
      const pre = `<pre>${escapeHtml(chunks[i])}</pre>`;
      if (i === 0) {
        await this.tg.sendMessage(telegramId, `${header}\n${pre}`, buttons);
      } else {
        await this.tg.sendMessage(
          telegramId,
          `(prompt việc #${assignment.id} — phần ${i + 1}/${chunks.length})\n${pre}`,
        );
      }
    }
    if (chunks.length > 1) {
      await this.tg.sendMessage(
        telegramId,
        `Prompt việc #${assignment.id} dài nên được chia thành ${chunks.length} phần ở trên. Nộp kết quả bằng /submit ${assignment.id} <kết quả>.`,
        buttons,
      );
    }
  }

  private async notifyAdmins(text: string, buttons?: InlineButton[][]): Promise<void> {
    for (const chunk of splitText(text, MAX_MESSAGE_LEN)) {
      for (const adminId of this.adminIds) {
        await this.tg.sendMessage(adminId, chunk, buttons);
      }
    }
  }
}

/** Chia prompt: đoạn đầu theo ngân sách riêng, các đoạn sau theo ngân sách đầy. */
export function splitPrompt(prompt: string, firstBudget: number, restBudget: number): string[] {
  if (prompt.length <= firstBudget) return [prompt];
  const first = splitText(prompt, firstBudget)[0];
  const rest = prompt.slice(first.length).trimStart();
  return [first, ...splitText(rest, restBudget)];
}
