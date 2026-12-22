# Lẩu Online — Bot Telegram thống kê online

**Lẩu Online** là bot Telegram **chỉ làm thống kê**: theo dõi số phòng/người đang chơi
**Cờ Tỷ Phú 3D** và lượt online/truy cập **Lẩu Game**, chạy trên
Cloudflare Workers, quản trị hoàn toàn bằng điện thoại.

Tin thống kê được **ghim trong chat admin** và **tự sửa số liệu mỗi
15 phút** (Durable Object alarm, không dùng cron). Chỉ admin
(`ADMIN_TELEGRAM_IDS`) dùng được; người lạ nhắn vào sẽ bị bỏ qua im lặng.

> Trước 2026-12-22 bot này là trung tâm điều phối 20 tài khoản Muse.
> Toàn bộ tính năng điều phối đã bị loại bỏ theo yêu cầu; code cũ còn
> trong lịch sử git của repo này, và database D1 cũ (bảng workers/tasks…)
> được giữ nguyên không xóa để rollback khi cần — code hiện tại không
> còn đọc/ghi D1 nữa.

## Lệnh

| Lệnh | Tác dụng |
| --- | --- |
| `/online` | Xem thống kê + bật tự cập nhật tin ghim 15 phút/lần (alias `/thongke`, `/batthongke`) |
| `/tatthongke` | Tắt tự động cập nhật (tin ghim giữ số liệu lần cuối) |
| `/start`, `/help` | Hướng dẫn |

Lần đầu gửi `/online`, bot gửi tin thống kê, ghim tin đó và bắt đầu tự
sửa nội dung mỗi 15 phút kèm dòng giờ cập nhật. Nếu tin ghim bị xóa,
lần cập nhật kế tiếp bot tự gửi + ghim tin mới.

## Kiến trúc

- **Cloudflare Worker** (TypeScript): nhận webhook Telegram tại
  `POST /webhook`, kiểm tra header `X-Telegram-Bot-Api-Secret-Token`
  (sai/thiếu secret là chặn 401, fail closed). `GET /` và `GET /health`
  trả trạng thái, không lộ secret.
- **Số liệu** lấy qua **service binding nội bộ** tới hai worker
  `cotyphu-signaling` (phòng/người chơi Cờ Tỷ Phú 3D) và `laugame-stats`
  (online/lượt xem Lẩu Game) — Cloudflare chặn worker gọi địa chỉ
  workers.dev của worker khác cùng tài khoản nên không fetch URL công khai.
- **Durable Object `StatsUpdater`** (SQLite): giữ chat/message của tin
  ghim, alarm 15 phút tự sửa tin; lỗi một lần vẫn hẹn lần kế tiếp.
  Không dùng cron trigger (tài khoản đã hết 5 slot cron của Workers Free).
- **GitHub Actions**: push lên `main` là tự chạy typecheck, test, deploy
  Worker, đồng bộ secrets và đăng ký webhook.

## Secrets

Đặt trong **GitHub Secrets** của repo (workflow tự đồng bộ sang
Cloudflare), không ghi vào code và không gửi qua chat:

- `TELEGRAM_BOT_TOKEN` — token từ @BotFather.
- `TELEGRAM_WEBHOOK_SECRET` — chuỗi bí mật tự chọn cho webhook.
- `ADMIN_TELEGRAM_IDS` — Telegram ID của admin, nhiều ID ngăn cách dấu
  phẩy. Tin thống kê ghim vào chat của admin đầu tiên trong danh sách.
- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `WORKER_URL` — cho
  bước deploy + đăng ký webhook.

Tên hiển thị của bot là **Lẩu Online** (đổi trong **@BotFather**
(`/setname`), code không đổi được.

## Phát triển

```bash
npm ci
npm run typecheck
npm test
npm run build   # wrangler deploy --dry-run
```

Deploy thật: push lên `main` (GitHub Actions) hoặc `npm run deploy`
khi đã đăng nhập wrangler.
