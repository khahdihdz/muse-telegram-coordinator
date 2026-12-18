# Bot Telegram điều phối 20 Muse

Bot Telegram làm **trung tâm điều phối 20 tài khoản Muse** (`muse-01` đến `muse-20`), chạy trên Cloudflare Workers + D1, quản trị hoàn toàn bằng điện thoại, không cần máy tính.

## Bot làm gì — và không làm gì

Bot giao việc cho **người phụ trách** từng tài khoản Muse: admin giao việc trong Telegram, bot gửi prompt cho đúng người, người đó sao chép prompt dán vào Muse của mình, làm xong gửi kết quả về bot, admin duyệt hoặc trả lại ngay trong Telegram. Bot theo dõi trạng thái, deadline và nhắc việc quá hạn.

Giới hạn cần biết rõ:

- Bot **không gửi prompt trực tiếp vào Muse** và không tự đăng nhập/chuyển tài khoản. Muse không có API điều khiển tài khoản khác; mỗi người phụ trách vẫn dán prompt và gửi kết quả thủ công (chỉ vài chạm trên điện thoại).
- Bot **không kiểm tra token/hạn mức** của các tài khoản Muse tự động.
- Bot không gọi API AI nên không phát sinh chi phí token riêng; token chỉ bị dùng trong từng tài khoản Muse khi làm việc.
- **Không chia sẻ bot token trong chat** hay bất kỳ đâu ngoài GitHub Secrets / Cloudflare Secrets. Ai có bot token đều điều khiển được bot.

## Kiến trúc

- **Cloudflare Workers** (TypeScript): nhận webhook Telegram tại `POST /webhook`, kiểm tra header `X-Telegram-Bot-Api-Secret-Token`; `GET /` và `GET /health` trả trạng thái, không lộ secret.
- **Cloudflare D1**: bảng `workers`, `invites` (chỉ lưu SHA-256 của mã mời), `tasks`, `assignments`. Schema ở `migrations/0001_init.sql`.
- **Nhắc việc quá deadline**: cron tự động đang **tắt** (tài khoản đã hết 5 cron trigger của Workers Free); admin nhắc tay bằng `/remind <mã việc>`. Bật lại cron theo hướng dẫn trong `wrangler.toml` khi còn slot.
- **GitHub Actions**: push lên `main` là tự chạy typecheck, test, áp dụng D1 migrations, deploy Worker, đặt secrets và đăng ký webhook.

## Chuẩn bị (chỉ bằng điện thoại)

### 1. Tạo bot với BotFather

1. Mở Telegram, tìm **@BotFather**, gửi `/newbot`.
2. Đặt tên hiển thị và username cho bot (username phải kết thúc bằng `bot`).
3. BotFather trả về **bot token** dạng `123456789:AA...`. Lưu token này vào nơi an toàn; bước 4 sẽ dán vào GitHub Secrets. Không gửi token vào bất kỳ cuộc chat nào.

### 2. Lấy Telegram ID của admin

Telegram ID là dãy số định danh tài khoản của bạn (không phải username). Cách lấy sau khi bot chạy: nhắn `/id` cho bot. Nếu muốn biết trước, nhắn cho bot công khai `@userinfobot` trên Telegram, bot đó trả về ID của bạn.

`ADMIN_TELEGRAM_IDS` là danh sách ID admin ngăn cách bằng dấu phẩy, ví dụ `111111111,222222222`. Chỉ các ID này mới giao việc, duyệt việc và tạo mã mời được.

### 3. Tạo D1 database trên Cloudflare

1. Mở trình duyệt điện thoại, đăng nhập [dash.cloudflare.com](https://dash.cloudflare.com).
2. Vào **Workers & Pages → D1 SQL Database → Create database**.
3. Đặt tên đúng `muse-telegram-coordinator`, tạo xong sao chép **Database ID** hiển thị trên trang database.
4. Mở repo GitHub của project này trên trình duyệt/app GitHub, mở file `wrangler.toml`, bấm sửa (biểu tượng bút chì), thay `REPLACE_WITH_YOUR_D1_DATABASE_ID` bằng Database ID vừa sao chép, rồi commit.

Đồng thời lấy thông tin Cloudflare cho GitHub Actions:

- **Account ID**: trong Cloudflare dashboard, trang Workers & Pages hiển thị Account ID ở cột phải (hoặc trong URL dashboard).
- **API Token**: vào **My Profile → API Tokens → Create Token**, dùng template **Edit Cloudflare Workers**, và đảm bảo token có quyền **D1 Edit** cho tài khoản của bạn. Tạo xong sao chép token (chỉ hiện một lần).

### 4. Đặt GitHub Secrets

Trong repo GitHub: **Settings → Secrets and variables → Actions → New repository secret**. Tạo đủ 6 secret sau:

| Secret | Giá trị |
|---|---|
| `CLOUDFLARE_API_TOKEN` | API token Cloudflare ở bước 3 |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID Cloudflare |
| `TELEGRAM_BOT_TOKEN` | Bot token từ BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | Chuỗi bí mật tự nghĩ, dài và khó đoán (chữ + số, không dấu cách). Bot dùng chuỗi này để xác thực webhook đến từ Telegram |
| `ADMIN_TELEGRAM_IDS` | Telegram ID của admin, ví dụ `111111111` hoặc `111111111,222222222` |
| `WORKER_URL` | URL của Worker sau lần deploy đầu, ví dụ `https://muse-telegram-coordinator.<subdomain>.workers.dev` (không có dấu `/` ở cuối) |

Lưu ý về `WORKER_URL`: URL Worker chỉ biết chắc sau lần deploy đầu tiên. Cách làm: cứ đặt tạm một giá trị, push code để workflow deploy lần đầu (bước đăng ký webhook có thể lỗi ở lần này), mở Cloudflare dashboard → Workers & Pages → `muse-telegram-coordinator` để xem URL thật, sửa secret `WORKER_URL` cho đúng, rồi vào tab **Actions** của repo chạy lại workflow (nút **Run workflow**) hoặc push một commit bất kỳ.

Workflow sẽ tự đồng bộ `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `ADMIN_TELEGRAM_IDS` từ GitHub Secrets sang Cloudflare Worker secrets, nên bạn không cần đặt tay trên Cloudflare. Nếu muốn đặt tay: Cloudflare dashboard → Workers & Pages → `muse-telegram-coordinator` → Settings → Variables and Secrets.

> **Lưu ý file workflow:** `.github/workflows/deploy.yml` đôi khi phải thêm tay qua giao diện web GitHub (Add file → Create new file → gõ đường dẫn `.github/workflows/deploy.yml` → dán nội dung → Commit), vì quyền ghi file workflow qua API/app có thể bị GitHub chặn riêng. Nếu push code mà không thấy workflow chạy trong tab Actions, hãy kiểm tra file này đã có trên repo chưa.

### 5. Deploy

Push code lên nhánh `main` (hoặc tab Actions → chọn workflow → Run workflow). Workflow chạy lần lượt: `npm ci` → typecheck → test → `wrangler d1 migrations apply DB --remote` → `wrangler deploy` → đặt Worker secrets → đăng ký webhook Telegram. Mọi bước xanh là bot đã sẵn sàng.

Kiểm tra nhanh: mở `https://<WORKER_URL>/health` trên trình duyệt, thấy `{"ok":true,...}`; nhắn `/start` và `/id` cho bot trên Telegram.

## Đăng ký 20 worker

Mỗi slot `muse-01`..`muse-20` gắn với một tài khoản Telegram của người phụ trách tài khoản Muse tương ứng.

1. Admin nhắn bot: `/invite 1` → bot trả mã mời một lần, hết hạn sau 24 giờ.
2. Gửi mã đó cho người phụ trách `muse-01`.
3. Người đó mở bot, nhắn: `/register <mã mời>`.
4. Lặp lại cho các slot còn lại: `/invite 2`, `/invite 3`, ... `/invite 20`.

Mã mời chỉ dùng được một lần; bot chỉ lưu bản băm SHA-256 của mã trong D1. Mỗi Telegram ID chỉ gắn được một slot, mỗi slot chỉ một người. Muốn đổi người: admin `/unlink muse-01` rồi `/invite 1` tạo mã mới. Xem tình trạng 20 slot bằng `/workers`.

Việc giao cho slot chưa đăng ký vẫn được ghi nhận; khi worker đăng ký xong, bot tự gửi các việc đang chờ của slot đó.

## Sử dụng hằng ngày

### Giao việc (admin)

```text
/task muse-03 24h | Dịch chương 1 | Dịch đoạn sau sang tiếng Việt:
<đoạn văn nhiều dòng>
/task auto | Kiểm tra lỗi | Mở file log và tìm nguyên nhân crash.
/task all 3d | Báo cáo tuần | Gửi tóm tắt công việc tuần này.
```

- Đích: `muse-01`..`muse-20` (một slot), `auto` (slot đã đăng ký ít việc nhất, ưu tiên đang rảnh), `all` (cả 20 slot).
- Deadline tùy chọn: `24h` = 24 giờ, `3d` = 3 ngày, tính từ lúc giao.
- Prompt nhiều dòng được giữ nguyên; prompt dài được bot tự chia thành nhiều tin nhắn, mỗi phần nằm trong khối dễ sao chép.

Worker nhận tin việc kèm nút **▶️ Nhận việc** / **⚠️ Báo lỗi**.

### Nộp kết quả (worker)

```text
/mytasks
/submit 12 https://link-ket-qua
/submit 12 Nội dung kết quả viết trực tiếp tại đây
```

`12` là mã việc bot ghi trong tin giao việc. Admin nhận thông báo kèm nút **✅ Duyệt** / **↩️ Trả lại**. Việc bị trả lại thì worker sửa và `/submit` lại cùng mã việc.

### Theo dõi và xử lý (admin)

```text
/workers      xem đủ 20 slot: đã gắn/chưa gắn, rảnh/bận
/status       tổng hợp số việc theo trạng thái
/queue        danh sách việc đang mở, deadline gần nhất trước
/remind 12    nhắc worker của việc 12 ngay
/cancel 5     hủy task 5 (mọi việc đang mở của task chuyển sang đã hủy)
```

Trạng thái việc: `pending` chờ nhận → `accepted` đang làm → `submitted` chờ duyệt → `approved` đã duyệt; ngoài ra `returned` bị trả lại, `error` worker báo lỗi, `cancelled` đã hủy.

Việc quá deadline chưa xong: admin nhắc tay bằng `/remind <mã việc>` (cron nhắc tự động đang tắt, xem `wrangler.toml`).

## Danh sách lệnh

| Lệnh | Ai dùng | Mô tả |
|---|---|---|
| `/start`, `/help` | mọi người | Hướng dẫn |
| `/id` | mọi người | Xem Telegram ID của mình |
| `/register <mã>` | worker | Gắn Telegram vào slot được mời |
| `/mytasks` | worker | Việc đang mở của mình |
| `/submit <mã việc> <kết quả>` | worker | Nộp kết quả |
| `/invite <1-20>` | admin | Tạo mã mời một lần, hạn 24 giờ |
| `/unlink muse-01` | admin | Gỡ worker khỏi slot |
| `/workers` | admin | Xem 20 slot |
| `/task <đích> [deadline] \| <tiêu đề> \| <prompt>` | admin | Giao việc |
| `/status` | admin | Tổng hợp trạng thái |
| `/queue` | admin | Việc đang mở |
| `/remind <mã việc>` | admin | Nhắc worker thủ công |
| `/cancel <mã task>` | admin | Hủy task |

## Chạy local / phát triển

```bash
npm install
npm run typecheck
npm test
npm run dry-run   # wrangler deploy --dry-run, không deploy thật
```

Biến môi trường cần có (xem `.env.example`, chỉ liệt kê tên biến): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `ADMIN_TELEGRAM_IDS`. Không commit giá trị thật vào repo.

## Cấu trúc project

```text
src/index.ts        Entry Worker: health, webhook (kiểm tra secret), cron
src/coordinator.ts  Logic lệnh, callback, giao việc, nhắc việc
src/parse.ts        Parse lệnh /task, slot, deadline
src/logic.ts        Mã mời + hash, chọn auto worker, chia tin dài
src/telegram.ts     Client Telegram Bot API
src/d1-store.ts     Truy cập D1
src/types.ts        Kiểu dữ liệu và interface Store
migrations/         Schema D1
tests/              Vitest (mock store + mock Telegram, không cần mạng)
.github/workflows/  Deploy tự động khi push main
```
