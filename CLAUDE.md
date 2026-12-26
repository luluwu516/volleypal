@AGENTS.md

# VolleyPal 專案說明

台灣人排球盃賽的「比賽日作業系統」。可安裝的 PWA，涵蓋：Google 表單報名 → 主辦確認名單 → 分隊 → 排賽程與裁判 → 現場計分 → 戰績與淘汰賽 → 公告。

**現況與方向**：v1 用於 2026-11-14 南加盃賽。2026-12 通用化成 v2，讓多個盃賽**輪流**使用同一個網站：北加盃賽（每年 5 月）、南加盃賽（每年 11 月）（見 D2）。**v2 已於 2026-12-22 上線**（`main`），正式環境見〈正式環境〉；第一個使用的是 2027 北加盃賽（隊伍報名）。設計與實作細節見〈v2 設計〉的各個「已實作」段落。〈核心領域邏輯（v1）〉等標了 v1 的章節是舊做法，留作背景；和現行程式衝突時以「已實作」段落為準。

使用者有三種：

- **球員 / 觀眾**：手機看公開頁面，不用登入
- **主辦（admin）**：PIN 登入後台，比賽當天多半用手機操作
- **代班計分的球員**：主辦把手機「鎖定」後交給他們計分（裁判模式）。鎖定的手機只能打開計分頁，可以計所有比賽

UI 文字一律繁體中文。程式碼、註解、commit message 用英文。

---

## 指令

```bash
npm run dev          # http://localhost:3000
npm run build        # 型別檢查 + 正式 build（CI 用 placeholder env 跑這個）
npm run lint         # ESLint
npm test             # vitest run，tests/**/*.test.ts
npx tsc --noEmit     # 單純型別檢查
```

改動完成前至少跑：`npx tsc --noEmit && npm run lint && npm test`。動到頁面或 route 的話再跑 `npm run build`。

CI（[.github/workflows/ci.yml](.github/workflows/ci.yml)）在 push / PR 到 `main` 時跑 lint → build → test。用 `npm install` 而不是 `npm ci`，因為 lockfile 在 macOS 產生，Linux 上的 optional binary 會讓 `npm ci` 失敗。

部署在 Vercel，push 到 `main` 就自動部署。**只有一個部署**，由目前的盃賽使用（D2）。

---

## 正式環境（2026-12-22 上線）

- **網址**：https://volleypal.vercel.app （Vercel 專案 `volleypal`，`main` 自動部署）
- **Supabase**：一個共用專案（region West US / North California），2026-12-22 建立。`0001` 是貼到 SQL editor 執行的，之後跑 `npm run migrate -- up` 補上 checksum。南加 v1 的舊專案（`volleypal_v1`）已刪除
  - 專案設定：Data API 開啟，**「Grant API access to new tables automatically」開啟**、「Enable RLS on new tables automatically」**關閉**。所以新建的表 anon 會自動拿到讀寫權限，**以後的 migration 只要建新表，都要在同一個檔案裡 `enable row level security`**（需要公開讀的再加 select policy），否則任何人都能用 anon key 讀寫那張表
  - Supabase 免費方案的另一個專案位置是開發者的其他專案，**不能動**
- **2026 年的資料**：備份 JSON（格式版本 1）和另外 dump 的 `score_edits`（計分修改紀錄）都存在 repo 以外（開發者本機和雲端）。上線前已用歷屆紀錄頁確認備份完整、名次和當年一致。含個資，不能進 repo
- **Vercel 環境變數**：三個 Supabase 變數和 `FORM_WEBHOOK_SHARED_SECRET` **只設 Production**（service role key 和 webhook secret 設成 sensitive）。Preview 沒有 Supabase 變數，所以 **PR 的 Vercel Preview 部署一定會在環境變數檢查失敗**：這是刻意的，Preview 永遠不會連到正式資料庫，不影響 merge。`GOOGLE_SHEETS_API_URL` 不設定
- **webhook secret 在上線時換過**，2026 南加的兩份表單已設成不接受回覆。南加舊的 Apps Script 會收到 401；南加 2027 年接表單時要用新的 secret
- **Supabase 免費專案低活動 7 天會暫停**：[vercel.json](vercel.json) 的 Vercel Cron 每天 17:00 UTC 打一次 `/api/health`（會查資料庫），讓專案保持活躍。暫停後能恢復多久，Supabase 文件說法不一（90 天或 1 年），所以不要依賴手動恢復。到 Vercel → Settings → Cron Jobs 看執行紀錄
- **Service worker**（[public/sw.js](public/sw.js)）：目前 cache 名稱是 `volleypal-v9`。上線時是 v8；v9 起**後台頁面（`/admin/*`）不寫入快取**，離線時直接顯示 offline.html。理由：後台頁面有報名者的 email 和電話，存在快取裡的話，離線時任何拿到手機的人（例如拿著鎖定手機的球員、登出之後）都能打開，繞過伺服器的登入和鎖定檢查。改名成 v9 是為了讓已安裝的手機刪掉 v8 已經存下來的後台頁面。新 worker 沒有 `skipWaiting()`，要等手機關掉所有 VolleyPal 分頁、重新打開才會換上。之後的發版如果需要讓手機丟掉舊快取，就再加 1
- **沒有 tournament 時**：首頁顯示「賽事資料準備中」，其他頁面顯示各自的空狀態。全新資料庫的第一筆：`insert into tournaments (name, year) values ('VolleyPal', 2027) returning id;`（其他欄位都有預設值，設定頁再改），回傳的 id 可以填進 Apps Script 的 `TOURNAMENT_ID`（選填，伺服器不使用，所有腳本都不需要）。第一位 admin 用 `scripts/hash-pin.mjs`
- **上線時還沒做完的**（2026-12-22）：北加的設定（設定頁）、Google service account（對帳用）、北加的報名表和 waiver 表接上 webhook（要用專案的隊伍報名表還是主辦方自己的表單，還在和主辦方討論）、主辦方的 admin 帳號

---

## 技術棧

| 層 | 選擇 |
|---|---|
| 框架 | **Next.js 16**（App Router、Turbopack）、React 19。**API 和慣例與舊版不同**，寫程式前先看 `node_modules/next/dist/docs/` |
| 語言 | TypeScript strict |
| 樣式 | Tailwind 4、Radix（`radix-ui`）、shadcn 風格元件在 `components/ui/` |
| 資料庫 | Supabase Postgres |
| 驗證 | `iron-session` cookie + `bcryptjs` PIN hash |
| 輸入驗證 | Zod（env、API body、webhook payload） |
| 通知 | Resend（選用，錯誤告警信） |
| 測試 | Vitest，只測純邏輯，不連資料庫 |

Next 16 要注意：

- Middleware 叫 **`proxy.ts`**（不是 `middleware.ts`，兩者同時存在會 build 失敗）
- 動態路由的 `params` 是 Promise，要 `await`
- `react-hooks/set-state-in-effect` lint 規則禁止在 effect 裡直接 `setState`。要同步「伺服器資料」和「本地編輯」時，用 render 時推導（`useMemo`）而不是靠 effect 修剪。範例見 [SkillStore.tsx](app/admin/teams/_components/SkillStore.tsx)

---

## 目錄結構

```
app/
  page.tsx               首頁：賽事資訊、場地、餐廳、倒數
  teams/                 公開隊伍名單（到 teams_public_at 才顯示）
  live/                  即時比分、賽程
  ranking/               小組戰績、對戰矩陣、淘汰賽樹
  admin/
    page.tsx             後台首頁（磚塊選單）
    login/               PIN 登入
    teams/               報名名單、候補、未配對 waiver、未分隊、分隊看板
    scheduler/           產生 / 重排賽程
    score/               選場次 → score/[matchId] 計分板
    settings/            賽事設定、下載 / 匯入備份、CSV 匯出
    reconcile/           與 Google Sheet 對帳、手動補件（D9）
    archive/             歷屆紀錄：在瀏覽器裡唯讀打開舊備份（D5）
    announce/            發公告
  api/
    admin/**             後台寫入（全部要 session）
    match/[matchId]/**   計分、發球、狀態、裁判（裁判模式也能用）
    auth/**              pin 登入、lock / unlock、logout
    form-webhook/        Google 表單進件
    emergency-broadcast/ 球員端緊急廣播（公開、多層限流）
    scores, announcements, health, report-error
components/
  ui/                    shadcn 基礎元件
  admin/                 後台共用（ScheduleList、PinConfirmDialog、RefereePicker…）
  ranking/               Bracket、GroupStandings、RoundRobinMatrix
  scoreboard/            LiveScoreboard
lib/
  tournamentFormat.ts    從設定推導賽制形狀
  scheduler.ts           小組循環 + 淘汰賽骨架 + 場地 / 時段 / 裁判分配
  autoFillKnockout.ts    比賽結束後自動把隊伍填進下一輪；結果收回時清掉下一輪
  matchWinner.ts         計分頁的自動勝方（先比勝局數，再比總得分）
  currentSet.ts          目前在打的局（最後一局有分數的），公開比分卡和計分頁共用
  staleView.ts           改比賽狀態時，比對畫面看到的狀態和勝方
  matchLabels.ts         比賽與隊伍來源的顯示文字（v2，由結構產生）
  teamBalancer.ts        分隊策略
  replaceTeams.ts        一鍵分隊 / 取消分隊寫入（RPC replace_teams）
  ranking.ts             積分排名與 tiebreak
  ranking-helpers.ts     DB 資料 → ranking 輸入
  zodiac.ts, mbti.ts     星座象 / MBTI 氣質分類
  db/types.ts            手寫的資料表型別（不是 generated）
  db/repository.ts       常用讀取（getCurrentTournament 等）
  supabase/server.ts     service-role client（只能在 server 用）
  supabase/client.ts     anon client（瀏覽器唯讀）
  auth/                  session 設定、requireXxx 守門函式
  rateLimit.ts           Postgres 限流，DB 掛掉時放行（fail open）
  google/                service account 授權、讀回應試算表（D9）
  reconcile.ts           Sheet 列和 form_submissions 的比對（D9）
  archive/               備份檔 → 檢視頁：去個資、版本轉換（D5）
  alert.ts               Resend 告警，SHA-1 去重
  env.ts                 Zod 驗證環境變數
supabase/migrations/     見〈資料庫〉
google-apps-script/      表單 → webhook 的 Apps Script（有自己的 README）
scripts/
  hash-pin.mjs           產生新增 admin 的 INSERT
tests/                   純邏輯單元測試
public/sw.js, manifest.webmanifest, offline.html   PWA
```

---

## 環境變數

範本在 [.env.example](.env.example)，由 [lib/env.ts](lib/env.ts) 用 Zod 檢查：

| 變數 | 說明 |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 公開讀取 |
| `SUPABASE_SERVICE_ROLE_KEY` | 伺服器寫入，繞過 RLS。絕不能進 client bundle |
| `SESSION_COOKIE_SECRET` | ≥ 32 字元，`openssl rand -hex 32` |
| `FORM_WEBHOOK_SHARED_SECRET` | 要和 Apps Script 的 `SHARED_SECRET` 一致 |
| `NEXT_PUBLIC_APP_TZ` | 預設 `America/Los_Angeles`，所有時間顯示都以此為準 |
| `RESEND_API_KEY` / `ALERT_EMAIL_TO` / `ALERT_EMAIL_FROM` | 三個都設才啟用告警 |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | 選填（D9 對帳）。Google service account 的 JSON 金鑰整份轉 base64、一行：`base64 -i key.json \| tr -d '\n'`。只有一個部署（D2），所以只有一個 service account；換盃賽時，新盃賽的回應試算表分享給同一個 service account。沒設定時對帳頁告訴主辦「需要開發者設定」，並請他先用手動補件，其他功能不受影響（主辦看不到 repo，所以錯誤訊息不指向 README）。建立步驟見 [google-apps-script/README.md](google-apps-script/README.md)〈對帳：service account〉 |
| `GOOGLE_SHEETS_API_URL` | **只給測試用**：本機整合測試把 Sheets API 指向假的伺服器。正式部署不設定（預設 `https://sheets.googleapis.com`）。`NODE_ENV=production`（`next build` / `next start`、Vercel）時一律忽略，避免誤設時把存取權杖送到別的主機，所以本機的假 Google 伺服器只能搭配 `next dev` |

只有一個部署，所以只有一組（D2）。`.env.local` 是正式環境的金鑰，不要 commit，也不要把內容送到任何外部服務。Google service account 的金鑰也一樣：只放在 Vercel 的環境變數和 `.env.local`，不能進 repo 或任何其他檔案。

---

## 權限與安全

- **`proxy.ts`**：每個 request 產生 CSP nonce（`strict-dynamic`）；`connect-src` 允許 `https://*.supabase.co` 和 `NEXT_PUBLIC_SUPABASE_URL` 的網域（計分頁直接用 anon key 讀比分；正式環境兩者相同，本機測試環境才需要後者）；沒有 `volleypal_admin` cookie 的 `/admin/*` 直接導去登入。這裡只檢查 cookie 是否存在，真正的驗證在 Node runtime。
- **後台 API 都要經過** [lib/auth/getSession.ts](lib/auth/getSession.ts) 的 `getAdminSession()`（它也負責 D18 的「停用立即失效」）：
  - **既有的 route** 都直接呼叫 `getAdminSession()`，自己檢查：沒有 `adminId` 回 401；一般後台寫入在 `sess.locked`（裁判模式）時回 403；計分 route（`app/api/match/[matchId]/**` 的 score / serving / status）在鎖定時照常可用（棄權 `forfeit` 例外，鎖定時回 403，見〈計分〉）。這幾個 route 還留著「鎖定到某一場（`sess.lockedMatchId`）時，其他場回 403」的檢查，但**目前沒有任何畫面會設定 `lockedMatchId`**（唯一的鎖定按鈕在 `/admin`，不帶場次），所以實際上鎖定不限場次
  - 同一個檔案裡的 `requireUnlockedAdmin()`（一般寫入）、`requireAdminSession()`（只要登入）把上面的檢查包成函式，失敗時**拋出** `Response`（401 / 403）。Route handler 不會自動處理拋出的 `Response`，所以新 route 使用時要接住並回傳它：`try { sess = await requireUnlockedAdmin(); } catch (e) { if (e instanceof Response) return e; throw e; }`。[lib/auth/guard.ts](lib/auth/guard.ts) 的 `unlockedAdminOr()` 把這段包好了，回傳 `{ sess }` 或要回傳的 `{ response }`（D9 的 route 用它；隊伍審核的 route 是直接寫 try/catch）
- **PIN 二次確認**（`PinConfirmDialog` + 後端再驗 PIN + rate limit）用在不可逆或影響大的操作：重新分隊和取消分隊（已有隊伍時；有任何比賽開打後兩者都不能做）、重新產生賽程（已有賽程、但還沒有比賽開打時）、刪除未配對 waiver、匯入備份，以及 v2 的隊伍報名「以新名單取代」（會刪除被移除隊員的報名）和「刪除隊伍」（會刪除全隊的報名）。新增這類操作時沿用同樣模式。**可以復原的操作不需要 PIN。**
- **登入只輸入 PIN，沒有帳號名稱**：[lib/auth/pin.ts](lib/auth/pin.ts) 拿 PIN 逐一和每位 admin 的 hash 比對，第一個相符的就是登入者。所以 PIN 本身就是身分，**PIN 不得重複**。
- **RLS**：anon key 只能讀 tournaments（不含回應試算表 ID 和 `tie_orders`，用欄位權限藏起來；authenticated 也一樣）/ matches / match_sets / announcements；teams / team_members 要到 `teams_public_at` 才能讀，隊伍模式只限已確認的隊伍（`0003`）；registrations（個資）、admins、score_edits 完全不開放。所有寫入都走 API route + service role。
- **Session 從登入算起 24 小時過期**（一個比賽日）。`getAdminSession()` 看 session 裡的 `loggedInAt`：超過 24 小時或沒有這個值，就和已停用的 admin 一樣當成未登入（`sessionExpired()`，[lib/auth/session.ts](lib/auth/session.ts)）。只靠 cookie 的期限不夠：iron-session 每次 `save()`（例如進入裁判模式）都會重新發一個新期限的 cookie，加密內容本身也有自己的有效期限。同一處也會檢查 admin 是否已停用，停用立即失效（D18）。改 PIN 不會讓其他手機登出；要讓某支手機立刻失效，只能停用那位 admin
- **後台頁面**一律呼叫 `requireAdminPage()`：未登入就導到登入頁；**鎖定（裁判模式）時導到 `/admin/score`**，只有兩個計分頁（`/admin/score`、`/admin/score/[matchId]`）傳 `{ allowLocked: true }`。理由：鎖定的手機在球員手上，其他後台頁面有報名者的 email 和電話。解鎖的入口（`LockedBanner`）在計分頁上
- **登入後的 `next`** 只接受站內路徑（[lib/auth/safeNext.ts](lib/auth/safeNext.ts)），其他一律回 `/admin`，避免有人用登入連結把剛登入的主辦導到假網站
- **限流**（[lib/rateLimit.ts](lib/rateLimit.ts)）：`clientIp()` 的 key 是 IPv4 的完整位址、**IPv6 的前 64 位元**（[lib/ipKey.ts](lib/ipKey.ts)）。一個網路通常分到一整段 /64，用完整位址的話，每次請求換一個位址就能繞過每個 IP 的限制
  - **猜 PIN 的全站上限**：登入（`/api/auth/pin`）和解鎖（`/api/auth/unlock`）除了每個 IP 每分鐘 5 次，還共用一個全站上限 `pin-guess:all`，**每小時 100 次**（`tryPinGuessBudget()`）。代價：有人故意用光它時，所有主辦最多一小時無法登入
  - 錯誤回報（`/api/report-error`）：每個 IP 每分鐘 10 次，加上全站每小時 20 次，避免灌爆告警信的額度
- **緊急廣播只在比賽日當天開放**（依 `NEXT_PUBLIC_APP_TZ` 判斷今天是不是 `match_day_date`，[lib/matchDay.ts](lib/matchDay.ts)）。沒填比賽日時一律不開放。其他日子球員端不顯示按鈕，API 也回 403。比賽日當天可以用設定頁的「開放球員緊急廣播」關掉。每個 IP 每 10 分鐘最多 5 則（場館 WiFi 下大家共用同一個 IP），全站每 30 分鐘超過 3 則後降級成一般公告
- **公開輪詢與免費額度**：Vercel Hobby（每月 100 萬次函式呼叫、100 萬次 CDN 請求，快取命中也算）和 Supabase Free（每月 5GB egress）都以月計，比賽日一天的輪詢就可能用完。所以：
  - 公告每 10 秒輪詢一次（`/api/announcements`，同一個回應帶 `hasLive` 給底部選單的「進行中」紅點，底部選單不另外輪詢）；`/live` 的即時比分每 5 秒（`/api/scores`，失敗時退避到最多 60 秒）
  - 兩個端點成功時回 `Cache-Control: public, s-maxage=3`：Vercel CDN 3 秒內把同一份給所有手機，資料庫每 3 秒最多被查一次。錯誤回應不快取。**這兩個回應不能含任何依使用者而不同、或不公開的資料**（`/api/scores` 只回 tournament 的 `num_courts` 和 `group_stage_time_limit_min`，隊伍只回 id 和名稱），也不能讀寫 cookie
  - 頁面在背景時（鎖螢幕、切到別的 App）不輪詢，回到前景立刻抓一次（[lib/pollWhileVisible.ts](lib/pollWhileVisible.ts)）
  - 所以緊急廣播最慢約 13 秒送到所有開著的頁面（10 秒輪詢 + 3 秒快取，主辦接受）
- 新增 admin 在後台「管理員與 PIN」操作。`node scripts/hash-pin.mjs <name>` 只在沒有任何人能登入時使用（例如全新的資料庫）：PIN 用提示輸入兩次、不會顯示，也不接受從參數傳入（參數會以明文留在 shell 的歷史紀錄裡），把輸出的 INSERT 貼到 SQL editor。

---

## 資料庫

Migration 在 [supabase/migrations/](supabase/migrations/)，用 `npm run migrate` 套用（見〈v2 設計 · D3〉），也可以貼到 Supabase SQL editor 執行。

| 檔案 | 內容 |
|---|---|
| `0001_init.sql` | v2 基準：所有 enum、資料表、RLS、grant 和 RPC（v1 的 0001–0006 已整併進來並刪除） |
| `0002_lock_down_rpcs.sql` | 撤銷 `bump_match_score`、`import_tournament_payload`、`try_rate_limit`、`purge_stale_rate_limits` 對 public / anon / authenticated 的執行權限（只有 service role 能用）；tournaments 的隱藏欄位（回應試算表 ID、`tie_orders`）對 authenticated 也藏起來，做法同 0001 對 anon |
| `0003_public_teams_confirmed_only.sql` | 重建 teams / team_members 的公開讀取 policy：除了到 `teams_public_at`，隊伍模式還要 `confirmed_at is not null`（個人模式的隊伍沒有 `confirmed_at`，不受影響）。公開頁本來就只列已確認的隊伍，這是讓 anon key 直接查詢也一樣 |
| `0004_bump_score_lock_match.sql` | `bump_match_score()` 讀比賽狀態時加 `for update`：結束比賽和加分同時發生時，加分以前會讀到舊的 live、照樣寫入。現在會等結束比賽寫完，再以 `match_finished` 拒絕。只改這一行（和註解） |
| `0005_record_forfeit.sql` | 新 RPC `record_forfeit()`（計分頁的「棄權」）：鎖住比賽列，檢查狀態是 pending / live、兩隊都已確定、沒有任何得分，在同一個交易內寫入 25:0 ×2、結束比賽、記錄勝方和一筆 `score_edits`（`after.action = "forfeit"`）。已撤銷 public / anon / authenticated 的執行權限。只新增函式，和舊程式相容 |
| `0006_import_keep_score_edits_new_season_name.sql` | `import_tournament_payload()`：`tie_orders` 缺欄位時補 `[]`（較早的格式 2 備份才能匯入）；匯入時保留 `score_edits`（見〈備份與還原〉）。`start_new_season()`：新增有預設值的 `p_new_name`、`p_new_year`、`p_expected_name`（見 D17）。加參數會變成另一個多載，所以先 drop 舊的簽名再建立；舊程式只帶原本 10 個具名參數時仍對得到新函式，照舊加 1 年、名稱不變（已用 supabase-js 驗證）。兩支都已撤銷 public / anon / authenticated 的執行權限 |
| `0007_replace_teams_confirm_registration.sql` | 個人模式的兩支新 RPC，都已撤銷 public / anon / authenticated 的執行權限。`replace_teams()`（一鍵分隊、取消分隊）：鎖住 tournament 列，有比賽 live / finished 回 `started`、隊數和畫面上看到的不同回 `stale`、成員不是剛好整份正式名單回 `roster_changed`，都不改任何資料；通過後在同一個交易內刪除比賽和隊伍、插入新隊伍和成員。`confirm_registration()`（確認報名）：鎖住 tournament 列後數正式名單和外籍人數，再更新，兩個確認同時送出時不會一起超過上限。只新增函式，和舊程式相容；新程式需要它們，**要先套用再部署** |
| `0008_form_submission_deadline_waived.sql` | `form_submissions` 新增 `deadline_waived_at timestamptz`：主辦按「照樣加入」接受截止後才送出的報名的時間（見〈D21 已實作〉的 `after_deadline`）。**可為 null、沒有預設值**：匯入 RPC 用 `jsonb_populate_recordset`，本來就不會套用預設值，可為 null 時較早的備份照樣能匯入，不用改匯入 RPC。這張表本來就只開放 service role，不加 policy。程式會寫入這個欄位，**要先套用再部署** |

### 主要資料表

- `tournaments`：一筆就是整個賽事的所有設定，每個資料庫永遠只有一筆（D1，唯一索引）
- `tournament_logos`：盃賽 logo（D25）
- `form_submissions`：每一筆表單送出的原始內容和處理結果（D21）
- `registrations`：報名者。`is_active = true` 是正式名單；隊伍模式確認隊伍時整隊改成 true
- `waivers`：每一筆 waiver 送出，`registration_id` 為 null 表示未配對（D10）
- `teams`、`team_members`（registration ↔ team）
- `matches`：`stage` / `group_label` / `tier` / `round` / `slot` 表示位置，`team_a_from` / `team_b_from` / `referee_from` 表示來源（D20）、`status`（pending / live / finished / canceled）
- `match_sets`：每局比分，主鍵 `(match_id, set_no)`
- `announcements`、`score_edits`（計分稽核）、`admins`、`rate_limits`、`import_backups`、`schema_migrations`

型別在 [lib/db/types.ts](lib/db/types.ts)，**是手寫的**，改 schema 時要同步更新。

### 修改正式資料庫的規則

新基準已在 2026-12-22 上線，所以：

- **只新增 migration 檔案**（`0002_xxx.sql`…），**不再修改 `0001` 或任何已套用的檔案**（腳本會比對 checksum 擋下）。規則見〈v2 設計 · D3〉：新欄位要有預設值，刪除或改名分兩次發版
- **新建的表要在同一個檔案裡開 RLS**（見〈正式環境〉：專案會自動把新表的權限給 anon）
- **新建的函式要在同一個檔案裡 `revoke execute ... from public, anon, authenticated`**：Postgres 預設讓 PUBLIC 執行新函式，anon key 就能透過 Data API 呼叫（0002 補上了 0001 漏掉的四支）
- 正式環境的 migration 由開發者在自己的終端機執行 `npm run migrate -- up`（連線清單 `.migrate-targets.json` 只在開發者電腦上）

- **部署順序**：程式碼用明確欄位清單查詢（`.select("id, num_teams")`）時，欄位不存在會出錯，所以 **SQL 要比部署先跑**。`select("*")` 則能容忍缺欄位（值為 `undefined`）。
- **AI 助手只能對正式資料庫做唯讀查詢**（用 `.env.local` 的 service role key 打 REST GET）。**只用 GET**：測試「anon 寫不進去」也不送 POST，因為那本身就是一次寫入嘗試。任何寫入都要產生 SQL 交給使用者執行，除非使用者明確要求。不要用 Vercel CLI 等需要登入正式帳號的工具，需要時先問使用者。
- 改 SQL 要先在 Docker Postgres 驗證，見下面的〈本機整合測試環境〉。

### 本機整合測試環境

只驗證 SQL 時架到第 2 步即可；要測 API route 和頁面時全部架起來。暫存檔一律放在 session 的 scratchpad（下面寫成 `$S`），**不要進 repo**；用完照第 8 步拆掉。

**1. Postgres 和角色**

```bash
docker network create vpnet
docker run -d --name vp-pg --network vpnet -e POSTGRES_PASSWORD=pg -p 55432:5432 postgres:16
docker exec -i vp-pg psql -U postgres -v ON_ERROR_STOP=1 <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login password 'auth' noinherit;
grant anon, authenticated, service_role to authenticator;
SQL
```

角色要先建好，`0001` 的 grant 和 RLS 政策才不會失敗。`service_role` 要有 `bypassrls`，才和 Supabase 一樣能繞過 RLS。

**2. 套用 schema**

依編號順序套用**全部** migration（只跑 `0001` 會少了之後的 RPC 和權限設定）：

```bash
for f in supabase/migrations/*.sql; do
  docker exec -i vp-pg psql -U postgres -v ON_ERROR_STOP=1 < "$f" || break
done
```

**3. PostgREST**

```bash
docker run -d --name vp-rest --network vpnet -p 54330:3000 \
  -e PGRST_DB_URI=postgres://authenticator:auth@vp-pg:5432/postgres \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET=volleypal-test-secret-0123456789abcdef \
  postgrest/postgrest
```

改了 schema 或 RPC 之後，執行 `notify pgrst, 'reload schema'` 讓 PostgREST 重新讀取。

**4. 去掉 `/rest/v1` 的 proxy（port 54331）**

supabase-js 會打 `<url>/rest/v1/<table>`，PostgREST 只認 `/<table>`。存成 `$S/proxy.mjs`，用**絕對路徑** `node $S/proxy.mjs` 在背景執行（第 8 步的 `pkill` 靠完整路徑找到它；用相對路徑啟動的話會漏掉，下次架環境時 port 會被佔住）：

```js
import http from "node:http";
http.createServer((req, res) => {
  const path = req.url.replace(/^\/rest\/v1/, "") || "/";
  const up = http.request({ host: "localhost", port: 54330, path, method: req.method,
    headers: { ...req.headers, host: "localhost:54330" } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(up);
}).listen(54331);
```

**5. 兩把測試 key**

用同一個 secret 以 HS256 簽 `role=anon` 和 `role=service_role` 兩個 JWT。存成 `$S/jwt.mjs`，執行 `node $S/jwt.mjs > $S/keys.env`：

```js
import crypto from "node:crypto";
const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (role) => {
  const h = b({ alg: "HS256", typ: "JWT" }), p = b({ role, exp: 2000000000 });
  const sig = crypto.createHmac("sha256", "volleypal-test-secret-0123456789abcdef")
    .update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${sig}`;
};
console.log(`ANON=${sign("anon")}\nSERVICE=${sign("service_role")}`);
```

**6. dev server（port 3123）**

**所有 env 都在指令上覆蓋。** Next 會自動讀 `.env.local`，那是正式環境的金鑰；只要漏掉一個變數，dev server 就可能連到正式資料庫。

```bash
source $S/keys.env
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54331 \
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON \
SUPABASE_SERVICE_ROLE_KEY=$SERVICE \
SESSION_COOKIE_SECRET=0123456789abcdef0123456789abcdef0123456789abcdef \
FORM_WEBHOOK_SHARED_SECRET=test-webhook-secret-0123456789 \
RESEND_API_KEY= \
ALERT_EMAIL_TO=alerts@example.com ALERT_EMAIL_FROM=noreply@example.com \
GOOGLE_SERVICE_ACCOUNT_KEY=$GKEY GOOGLE_SHEETS_API_URL=http://localhost:54340 \
npx next dev -p 3123
```

- Google 的兩個變數一定要覆蓋：`.env.local` 裡如果有真的金鑰，漏掉的話 dev server 會去讀正式的回應試算表。測試用假金鑰（自己產生 RSA 金鑰，`token_uri` 指向 `http://localhost:54340/token`，整份 JSON 轉 base64 存成 `$S/gkey.env` 的 `GKEY`），再在 `$S` 放一支假的 Google 伺服器（port 54340）回應 `/token` 和 Sheets API 的 `/v4/spreadsheets/...`，試算表內容從 `$S` 裡的 JSON 檔讀，測試改寫它就能換資料。用不到對帳時，`GOOGLE_SERVICE_ACCOUNT_KEY=` 設成空字串即可
- `RESEND_API_KEY` 設成空字串，告警就不會啟用。`ALERT_EMAIL_TO` / `ALERT_EMAIL_FROM` 要填格式正確的假 email，空字串會讓 [lib/env.ts](lib/env.ts) 的驗證失敗
- 確認真的連到本機：用只存在測試資料庫的 admin PIN 登入，再查本機的 `rate_limits` 有沒有新增紀錄
- **本機的 `npm run build` 一律用測試 env 覆蓋（同上面 dev server 那一串），不要讀 `.env.local`**：build 時預先產生頁面會查詢資料庫，讀 `.env.local` 就會連到正式資料庫。
- 跑 `npm run build` 前先停掉 dev server；build 也要用同樣的 env 覆蓋。build 會把 `NEXT_PUBLIC_*` 寫進 `.next`，之後要在本機 `npm run start` 的話，先用正常的 env 重新 build

**7. 用 vitest 跑整合測試**

整合測試和它的 config 都放在 `$S`，不進 repo。config 要寫成**不 import 任何套件的純物件**（`.mjs`）：它在 repo 外面，Node 從它所在的資料夾找不到 `vitest/config`。`root` 指回 repo，測試檔裡的 `import ... from "vitest"` 才解析得到；`@` 也指回 repo 根目錄：

```js
// $S/vitest.config.mjs
const repo = "/path/to/volleypal";
export default {
  root: repo,
  resolve: { alias: { "@": repo } },
  test: { include: ["/絕對路徑/到/$S/*.test.ts"], testTimeout: 120000 },
};
```

在 repo 根目錄執行：`npx vitest run --config $S/vitest.config.mjs`。測試裡需要的 key 用 env 傳進去（例如 `SERVICE=$SERVICE npx vitest run ...`）。測試可以直接用 `fetch` 打 dev server 的 API（先打 `/api/auth/pin` 拿 cookie），用 service key 打 `http://localhost:54331/rest/v1/...` 準備和檢查資料。

**注意事項**

- 測試資料的 UUID 要符合 v4 格式（第 3 段以 `4` 開頭，第 4 段以 `8`–`b` 開頭），例如 `11111111-1111-4111-8111-111111111111`。zod 4 的 uuid 驗證很嚴，其他格式會被當成不合法
- admin 管理、PIN 登入、新一屆等 API 每分鐘限 5 次。測試之間先執行 `delete from rate_limits`
- 想讓每個情境都從同一份資料開始：先 `pg_dump -Fc` 存一份種子，每個情境前用 `pg_restore --clean --if-exists` 還原，再 `notify pgrst, 'reload schema'`

**8. 拆掉**

```bash
pkill -f "next dev -p 3123"; pkill -f "$S/proxy.mjs"; pkill -f "$S/fakegoogle.mjs"
docker rm -f vp-rest vp-pg && docker network rm vpnet
# 確認沒有東西還佔著 port；有的話用 lsof 列出的 PID 結束它
lsof -nP -iTCP:3123 -iTCP:54330 -iTCP:54331 -iTCP:54340 -iTCP:55432 -sTCP:LISTEN
```

### 備份與還原

- 「下載賽事資料」→ [export/route.ts](app/api/admin/export/route.ts)：內容由 [lib/backup.ts](lib/backup.ts) 產生（`format_version: 2`），包含 tournament、tournament_logos、form_submissions、registrations、teams、team_members、waivers、matches、match_sets、announcements。**刻意不含 `admins`**（PIN hash）和 `score_edits`。表名是 `lib/backup.ts` 的 `BACKUP_TABLES`，刻意不備份的在 `NOT_BACKED_UP`（附理由）；`tests/backupTables.test.ts` 從 `supabase/migrations/*.sql` 讀出所有資料表（[tests/sqlSchema.ts](tests/sqlSchema.ts)），**新表沒有放進其中一份清單就會失敗**
- 每張表都用 `{ count: "exact" }` 讀，筆數和讀到的不同就整份失敗：PostgREST 一次最多回傳 1000 筆（Supabase 的預設），超過的部分會被直接截掉、不報錯，少一部分資料列的備份看起來仍然完整
- 匯入 → [import/route.ts](app/api/admin/import/route.ts)：只接受同一個格式版本（D22）。先用 `snapshotBeforeChange()`（[lib/backup.ts](lib/backup.ts)，開始新一屆共用）把目前狀態存進 `import_backups`（失敗就中止），再呼叫 `import_tournament_payload()` 在一個交易內清空重建。**匯入會刪掉目前的 tournament 和它的所有資料**；舊格式的備份用歷屆紀錄頁（D5）查看
- **匯入保留計分修改紀錄**（`0006`，2026-12 決定）：`score_edits` 跟著比賽 cascade 刪除，備份和匯入前快照都沒有它，以前比賽當天一還原就全部消失。RPC 在刪除前把它暫存起來，寫完資料後插回 `match_id` 仍然存在的那些（同一份備份的比賽 id 不變，所以全部保留；備份裡沒有的比賽，它的紀錄丟掉、不讓匯入失敗）；`admin_id` 指向不存在的 admin 時設成 null。已在本機驗證：匯入同一份備份筆數和內容不變、少一場比賽時只少那場的紀錄、比賽 id 全部不同時一筆都不插回
- **新增資料表或欄位時，`lib/backup.ts`、匯入 RPC、歷屆紀錄的去個資（`lib/archive/redact.ts`）都要一起檢查**（import 的 Zod schema 由 `DATA_TABLES` 產生）。`jsonb_populate_record` **不會套用資料表的預設值**，JSON 裡沒有的欄位一律變成 null：新增有預設值的 not null 欄位時，要在匯入 RPC 的 `jsonb_build_object(...)` 補上預設值（目前有 `theme_color`、`tie_orders`），否則較早的備份會匯入失敗
- Supabase 有 `pg_safeupdate`，不帶 WHERE 的 DELETE 會被擋，所以匯入 RPC 用 `where id in (select id from tournaments)`

---

## 核心領域邏輯（v1）

（v1 的做法，留作背景。現行程式見〈v2 設計〉的各個「已實作」段落。）

### 報名流程

1. Google 表單 → Apps Script `onFormSubmit` → `POST /api/form-webhook`（Bearer secret，`timingSafeEqual` 比對）
2. `form_type: "registration"`：用 `(tournament_id, email)` upsert；沒有 email 時用 `(name, birthday)` 去重。
3. `form_type: "waiver"`：用小寫 email 找報名者並寫入 `waiver_signed_at`；找不到就進 `pending_waivers`。手動配對會**刪除** pending 列，所以配錯無法追查（v2 D10 修正）。
4. 主辦確認付款 → `confirm`，檢查：waiver 已簽、未超過 `max_active_participants`、外籍名額 `max_non_taiwanese`。
5. 表單欄位用 `pick()` 依別名做子字串比對，別名太短會誤配到其他題目（回歸測試 `preferredNamePick.test.ts`）。

報名表和 waiver 表的 Apps Script trigger **各自獨立**，可能只有一個壞掉。2026 年報名表的 trigger 停擺約 6 週都沒人發現。有人說「有填表但系統裡沒有」時，先確認是哪個 trigger 停了，再比對 Google Sheet 和資料庫。設定方式見 [google-apps-script/README.md](google-apps-script/README.md)。

### 賽制：[lib/tournamentFormat.ts](lib/tournamentFormat.ts)

**賽制從數字推導，不用列舉。** 早期用 enum 列出「8 隊」「6 隊…」，每多一種隊數就要加選項，而且把「隊伍數」和「要不要打名次戰」混在一起，後來重寫了。v2 的多分組與分級（D11、D12）也必須延續這個原則。

v1 設定：`num_teams`（4–16 偶數，分 A、B 兩組）、`group_rounds`（1 或 2）、名次戰開關 `skip_third_place` / `skip_silver_bracket`（不打排位賽）/ `skip_silver_third_place`。

v1 推導：爭冠組 = 各組前 2 名交叉準決賽（A1–B2、B1–A2）→ 決賽 + 季軍戰；剩下的隊伍視每組隊數：2 隊 → 無；3 隊 → 一場 5-6 名（A3–B3）；4 隊以上 → 5-8 名交叉準決賽，第 5 名以後依小組戰績排名。

`refereeCoverage()`：同時段跑 k 場需要 2k 隊上場 + k 隊當裁判 = 3k 隊；實際能同時進行的場數 = `min(場地數, 2 × floor(每組隊數 / 2))`。

### 分隊：[lib/teamBalancer.ts](lib/teamBalancer.ts)

（已改成「分類方式 × 分法」，見〈D14、D15、D8、D23 已實作〉。以下是 v1。）

- `zodiac_together` / `mbti_together`：同類（火土風水 / NF NT SJ SP）分在一起，每類拆兩隊，**只能 8 隊**
- `zodiac_mixed` / `mbti_mixed`：每隊混合各類，貪婪分配後做交換最佳化（技術分數、性別、位置）
- 技術分數 `skill_level` 為 1–10。球員在報名表以 D–S 自評，主辦再逐一換算成分數。

### 賽程：[lib/scheduler.ts](lib/scheduler.ts)

（已改寫成 D20 的結構，見〈D20 已實作〉。以下是 v1。）

- 小組循環配對 → 貪婪分配場地與時段：同一隊不同時出現在兩個場地，盡量不連打
- 小組賽裁判：從該時段休息的隊伍挑，優先選上個時段沒當裁判的
- 淘汰賽骨架先只填 `team_*_source` 文字
- 分組用蛇行種子（8 隊：A B B A A B B A）
- 重新產生賽程會清掉現有比賽，所以已有賽程時要 PIN

### 淘汰賽自動填入：[lib/autoFillKnockout.ts](lib/autoFillKnockout.ts)

（已改成 D20 的單一規則，見〈D20 已實作〉。以下是 v1。）

比賽狀態改成 finished 時（[status/route.ts](app/api/match/[matchId]/status/route.ts)）：

- 小組賽全部結束（finished 或 canceled）→ 依排名填入準決賽
- 兩場準決賽結束 → 填入決賽與季軍戰
- **只填空欄位**，主辦手動改過的不覆蓋
- 用 `team_a_source` 字串辨認場次。改這些字串時，scheduler 和 autoFill 要一起改。正式資料庫的舊比賽列可能還是舊英文字串（`Gold Semi 1 W`），沒有程式依賴它們。
- v1 淘汰賽裁判：一場結束後，敗隊擔任下一場還沒有裁判的淘汰賽的裁判（v2 D13 改成預排）

### 排名：[lib/ranking.ts](lib/ranking.ts)

Tiebreak：勝場 → 總得分 → 局數比 → 分數比（已改為 D24，見〈D24 已實作〉）。只計 finished；canceled 不計，也不卡淘汰賽。限時小組賽可能在局中結束，由領先方獲勝。（現行的「領先方」見下面〈計分〉的自動勝方。）

### 計分

- 加減分一律走 `bump_match_score()` RPC（`INSERT ... ON CONFLICT DO UPDATE`），避免兩支手機同時計分時遺失更新；發球權轉換在同一交易內。**不要改成先 SELECT 再 UPDATE。**
- 每場每個 admin + IP 每分鐘最多 60 次寫入
- 已結束的比賽不能加減分（RPC 回 `match_finished`），要先「重新開放」。RPC 讀狀態時鎖住比賽列（`0004`），所以另一支手機同時按結束時，這一分會被拒絕，不會在結束後寫進去。以前的「直接設定比分」（`action: "set"`）沒有畫面使用，已刪除
- **棄權**（2026-12 決定）：隊伍沒到時，計分頁的「隊伍沒到：記錄棄權」選哪一隊棄權，確認後對方勝、記成 25:0、25:0，比賽結束（`POST /api/match/[matchId]/forfeit` → RPC `record_forfeit()`，`0005`；條件在 [lib/forfeit.ts](lib/forfeit.ts)）。只有還沒有任何得分（0:0 的局不算得分）、未結束也未取消、兩隊都已確定的比賽才顯示按鈕；有分數的比賽照一般流程結束。一般確認對話框，不需要 PIN：「重新開放」可以收回（收回結果的規則照常套用）。**鎖定（裁判模式）時不顯示，API 回 403**：和其他計分 route 不同，因為鎖定的手機在球員手上。和加分同時發生時，兩者都先鎖比賽列，後到的會被拒絕（加分回 `match_finished`，棄權回「已經有得分」）。完成後跑 autoFill。已知不便：重新開放後 25:0 的比分還在，要改成別的結果得用 −1 一分一分扣回去
- **計分頁的失敗處理**（[AdminScoreboard.tsx](app/admin/score/[matchId]/_components/AdminScoreboard.tsx)）：加分、換發球、改狀態失敗（錯誤、10 秒逾時、斷線）時，**從伺服器重新讀這場的比分、發球權和狀態**（`readMatchState()`，用 anon key 讀 `matches` 和 `match_sets`），不回滾。回應遺失或逾時時，伺服器可能已經寫入；回滾後計分的人再按一次，就會多算一分。重新讀取也失敗時保留畫面，提示網路有問題
- **兩支手機計同一場**：計分頁每 5 秒（頁面在前景時）重新讀一次，對方的分數和狀態 5 秒內出現；自己的請求還在進行中時不套用。改狀態時送出畫面上的狀態和勝方（`expectedStatus`、`expectedWinnerTeamId`），和資料庫不同就回 409（[lib/staleView.ts](lib/staleView.ts)），寫入也帶「讀到的狀態和勝方」條件，所以停在舊畫面的手機不能蓋掉另一支手機剛記錄的結果
- **自動勝方**（現行規則，2026-12 決定，[lib/matchWinner.ts](lib/matchWinner.ts) 的 `matchWinner()`）：先比勝局數；勝局數相同（限時預賽在 1:1 或某局中途結束）才比總得分；兩者都相同就由主辦在計分頁手動選。0:0 的局不算，局中途平分的局不算任何一方的勝局。v1 只看總得分，三局兩勝時會把 1:2 但總分較高的一方判成勝方。自動勝方只是「結束比賽」按鈕上的建議，status route 記錄主辦按下的那一方
- 裁判模式：`/api/auth/lock` 把 session 鎖定，鎖定後可以計所有比賽，其他後台操作和頁面都被擋下（見〈權限與安全〉），解鎖要重新輸入 PIN

### `/admin/teams` 的區塊

- **報名名單 / 候補**：改技術分數、確認、退回候補、刪除。技術分數由 `SkillStore` 在 client 端即時套用，隊伍平均立刻更新。
- **未配對 waiver**：手動配對；刪除要 PIN（曾有主辦在手機上誤刪）。
- **未分隊**：正式名單中還沒有隊伍的人（例如臨時替補），沒有人時整個區塊不顯示。用 `PATCH /api/admin/team-members/[registrationId]` 指派隊伍。
- **分隊看板**：拖拉調整、改隊名。
- （現行做法見〈D14、D15、D8、D23 已實作〉的「報名確認與分隊」）

---

# v2 設計（2026-12 定案，2026-12-22 上線）

目標：**一套程式、一種 schema，部署給任意盃賽使用**。不論個人報名或隊伍報名、6 隊或 12 隊都能用，加入新盃賽不需要改程式。

已知時程：北加盃賽 2027 年 5 月，南加盃賽 2027 年 11 月。v2 已在北加開始報名前（2026-12-22）上線。

## 部署與資料

**D1. 每年清空。** 歷史只存在備份 JSON 裡。同一個部署永遠只用**同一筆 tournament**，每年在上面清空重來，所以 Apps Script 的 `TOURNAMENT_ID` 不必每年更換，`getCurrentTournament()` 也不會取錯。

**D2. 一個部署、一個資料庫，盃賽輪流使用。**（2026-12 修改，原本是每個盃賽各自部署）
- 只有一個 Vercel 專案（沿用南加的網址）和一個 Supabase 專案。App 名稱固定是 VolleyPal；盃賽名稱、主題色和 logo 跟著目前的盃賽換（D25）
- 兩個盃賽的使用期間不重疊：北加大約 1–5 月，南加大約 6–11 月。**換盃賽的流程**：下載備份 →「開始新一屆」（D17）填新盃賽的名稱和年份，清空全部資料、上一個盃賽的場地、連結、主題色和 logo，停用上一個盃賽的 admin（都是預設選項）→ 到設定頁填新盃賽的報名方式、賽制、場地、連結、主題色和 logo → 新盃賽的表單接上 webhook，回應試算表分享給 service account
- 理由：Supabase 免費方案最多 2 個啟用中的專案，另一個位置被開發者的其他專案佔用，而且不能暫停；兩個盃賽本來就不會同時進行
- 資料庫裡仍然只有一筆 tournament（D1），不是同時放多個盃賽。不採用「資料庫裡放多個 tournament」，因為那需要大改：`getCurrentTournament()` 取最新一筆、`admins` 沒有 `tournament_id`、匯入會刪掉所有 tournament
- **過去的資料用歷屆紀錄頁（D5）在瀏覽器檢視，不要用匯入**：匯入會覆蓋目前盃賽的所有資料
- 免費專案連續 7 天沒有使用會自動暫停。報名期間如果被暫停，webhook 會失敗；資料仍在 Google Sheet 裡，可以用對帳（D9）補回
- 部署和設定由開發者一人處理，不在 App 裡設跨盃賽的超級管理員
- 程式碼裡**不能寫死任何盃賽專屬的內容**（地名、賽事名稱、規則）。這些都放在 `tournaments` 的設定裡

**D3. Migration 規則。**
1. 先重寫一次 `0001` 作為新基準，把 0002–0006 和所有 v2 的 schema 變更整併進去。**所有 v2 的 schema 變更都要先定案，再一次寫入**，避免剛重寫完就要追加 migration。
2. 新基準上線後，**只新增檔案**（`0002_xxx.sql`…），不再修改舊檔。新盃賽從頭依序執行，結果和其他資料庫完全相同。
3. 每個 migration 都要**和上一版程式相容**（先擴充、再收斂）：新欄位一定要有預設值；刪除或改名欄位要分兩次發版，第一版讓程式不再使用，第二版才刪除。這樣即使漏跑某個資料庫，也只是新功能不能用，而不是整個網站壞掉。
4. 新增 `schema_migrations` 表，加上一支腳本：讀取本機的「各盃賽資料庫連線清單」（不進 repo），對每個資料庫列出並依序執行還沒跑過的 migration。**不放在 CI 自動執行**，以免 CI 握有所有正式資料庫的密碼。

**已實作**：[scripts/migrate.mts](scripts/migrate.mts)，邏輯測試在 `tests/migratePlan.test.ts`。

```bash
npm run migrate                        # 列出每個資料庫的狀態（唯讀）
npm run migrate -- up                  # 顯示計畫 → 輸入 yes → 套用
npm run migrate -- up --target socal   # 只處理指定的盃賽（可重複）
```

- 連線清單放在 repo 根目錄的 `.migrate-targets.json`（已 gitignore）：`[{"name":"socal","url":"postgresql://...","ca":"/絕對路徑/prod-ca.crt"}]`。URL 用 Supabase 的 **Session pooler**（Dashboard → Connect，port 5432）
- **CA 憑證**（`ca`，選填，2026-12 決定）：從 Supabase Dashboard → Database Settings → SSL Configuration 下載，**放在 repo 以外**，填絕對路徑。有設定時驗證伺服器憑證和主機名稱（`rejectUnauthorized: true`）：沒有驗證的話，在不信任的網路（例如場館 WiFi）上，同一個網路的人可以假裝成資料庫，接手一條對正式資料庫有完整權限的連線。任何一個 `ca` 讀不到檔案，就在連線前整次中止。沒設定時照舊加密但不驗證，並印出警告和下載方式；本機（localhost）沒設定時不用 TLS。URL 裡的 `sslmode` 會被忽略（pg 會讓它蓋過程式的設定）。已用 Docker 的自簽憑證驗證：正確的 CA 可以連線並套用、別的 CA 和不符的主機名稱都被拒絕、檔案不存在時中止、沒設定時印出警告。Supabase 的憑證能不能驗過 Session pooler，要在第一次設定時確認
- 每個檔案和它的 `schema_migrations` 紀錄在同一個 transaction 裡，失敗就 rollback。檔案開頭寫 `-- migrate:no-transaction` 則不包 transaction
- 會擋下的情況：已套用的檔案被改過（比對 checksum）、資料庫有 repo 裡沒有的 migration、編號比已套用的還小的檔案、v1 資料庫（有資料表但沒有 `schema_migrations`）。只要有任何一個資料庫被擋下，這次就什麼都不套用
- 遇到第一個失敗就停止，後面的檔案和還沒輪到的資料庫都不套用
- 也可以照舊把檔案貼到 SQL editor 手動執行；`0001` 會自己寫入 `schema_migrations`，腳本下次執行時會補上 checksum

**D4. 南加資料庫砸掉重建。** 用新基準重建，不寫「舊 → 新」的轉換 SQL，也不要求舊備份能匯入新資料庫。前提是：**重建前先下載一份最新備份，並確認檔案能打開、內容完整。**
- 做法（2026-12 決定，配合 D2）：刪除南加 v1 的 Supabase 專案，建立一個新的共用專案並套用新基準。不在原專案裡清空重建，因為 Supabase 在 `public` schema 上有預設權限，清空時容易一併刪掉。網站沿用南加的 Vercel 專案，只換 Supabase 的三個環境變數
- 備份 JSON 不含 `admins` 和 `score_edits`。admin 在新資料庫重新建立；需要保留計分修改紀錄的話，刪除前另外做一份資料庫 dump

**D4 已完成**（2026-12-22）：下載南加最新備份並用歷屆紀錄頁確認完整 → 另外 dump `score_edits` → 關閉南加 2026 的表單 → 刪除 `volleypal_v1` → 建立共用專案並套用 `0001` → 建立 tournament 和第一位 admin → 換 Vercel 的 Production 變數（含新的 webhook secret）→ merge `v2` 到 `main`（PR #1）。詳見〈正式環境〉

**D5. 歷屆備份檢視頁。**
- 後台頁面：主辦選一個備份 JSON，瀏覽器直接讀取並唯讀顯示，**不寫入資料庫、不上傳**
- 顯示：隊伍與成員（個人模式加上球員技術分數）、小組戰績與對戰矩陣、淘汰賽結果
- **不顯示個資**：電話、email、生日
- export 加上 `format_version`，沒有這個欄位的（2026 年的）視為 v1。每次格式變動就新增一支 `vN → vN+1` 的純函式轉換，依序串起來，再交給現有元件顯示
- 每一年的真實備份**去識別化後**（換假名，刪電話、email、生日）存進 `tests/fixtures/`，當作回歸測試。2028 年必須能檢視 2026 和 2027 年的備份。

**D5 已實作**：
- 頁面在 `/admin/archive`（「歷屆紀錄」，從賽事設定頁的「資料備份」進入）。選檔後全部在瀏覽器裡處理：`loadArchive()`（[lib/archive/load.ts](lib/archive/load.ts)）= 解析 JSON → **去個資** → 版本轉換 → Zod 檢查 → 給元件用的 `Archive`。不上傳、不寫入資料庫。壞檔、不認得的版本都回一句說明，不會整頁出錯
- **去個資是第一步**（[lib/archive/redact.ts](lib/archive/redact.ts)）：只留下檢視頁會顯示的表（tournament、teams、team_members、registrations、matches、match_sets），form_submissions、waivers、pending_waivers、公告整張丟掉；再在任何深度刪掉 `PII_KEYS`（phone、email、birthday）和表單原始答案（`raw_form_payload`、`raw_payload`、`responses`）。`Archive` 的成員型別也沒有這些欄位。**migration 新增個資欄位時要加進 `PII_KEYS`**；`tests/archive.test.ts` 從 migration 的 SQL 讀出 registrations 的欄位（不是 fixture，fixture 停在產生的那一天），每個都要已經歸類
- **版本轉換**（[lib/archive/upgrade.ts](lib/archive/upgrade.ts)）：`UPGRADES[n]` 把版本 n 轉成 n+1，依序串起來。沒有 `format_version` 的是 v1。格式變動時：`FORMAT_VERSION` 加 1、加一支轉換、產生一份新版本的 fixture
- **v1 → v2**（[lib/archive/v1.ts](lib/archive/v1.ts)）：`phase` → stage / tier / round / slot（準決賽的 slot 看 A 隊來自哪一組；小組賽依時間排序）；來源字串（新的「A 組 #1」「準決賽 1 勝者」「5-8 準決賽 2 敗者」、舊的「Group A #1」「Gold Semi 1 W」）→ `team_*_from`，讀不懂的用推導賽制裡同一位置的來源；`skip_*` → `tier_options`；`waiver_signed_at` + `pending_waivers` → `waivers`（已配對的標 `auto_email`，2026-12 決定）；移除 `mode`、`raw_form_payload`、`team_members.role`；後來才有的 `tie_orders`、`theme_color` 給預設值，`tournament_logos` 是空的。測試拿轉換結果的欄位和 migration SQL 的欄位比對（不是和 fixture 比，fixture 停在產生的那一天）
- **最終名次**（`finalPlacements()`，[lib/ranking-helpers.ts](lib/ranking-helpers.ts)）：各級決賽、季軍戰；沒打或取消季軍戰時兩支準決賽敗隊並列；不打的級別和銅級以下依預賽成績
- **fixtures**：`tests/fixtures/backup-2026-v1.json`（2026 南加，去識別化：球員、隊名換成假的，電話、email、生日、表單原始答案、公告內容、場地與連結都移除或換成範例；比分、賽程、技術分數保留），測試要求名次和 2026 年實際結果一致。`tests/fixtures/backup-v2-team.json` 用本機整合測試環境走真的流程產生（隊伍模式、4 組 12 隊、銅級不打季軍戰），資料全是假的

## 報名

**D6. `registration_mode`**：值為 `individual` 或 `team`，在賽事設定中選定，報名開始後、或已有任何報名或隊伍時不可切換（2026-12 修改：原本只看報名開始時間，但它可以不填，開始新一屆也會清掉，表單已經在收報名時仍能切換）。賽程、計分、戰績、淘汰賽只看 `teams`，兩種模式共用。

**D7. 隊伍模式。**
- 每隊人數上下限是每個盃賽的設定（`min_team_size` / `max_team_size`，例如 6–12）
- 隊長付款，主辦**以隊伍為單位**確認。確認條件是人數在上下限之內，以及外籍名額（D8 的 `team` 範圍）
- 隊伍報名表一次建立 `teams`，以及所有成員的 `registrations` 和 `team_members`
- **每位隊員都要簽 waiver，但只提醒，不阻擋確認也不阻擋上場**（到現場再要求補填）。後台每隊顯示「waiver 8/10」，未簽齊的隊伍列在一個琥珀色區塊
- **名單只能由主辦在後台修改**（新增或移除隊員），每次修改都檢查人數上下限。報名表只用來建立隊伍；同一隊重複送出時不覆蓋，列入待處理（D21，`duplicate_team`）
- 同一個 email 出現在兩隊：後送出的那筆被拒絕，列入待處理（`email_in_other_team`），不會悄悄移動
- 技術分數、分隊策略、分隊看板的 UI 全部隱藏；`/admin/teams` 換成「隊伍審核」

**D6、D7 報名表進件已實作**（隊伍審核見下一段）：
- **隊伍報名表**：[google-apps-script/createCaptainTeamForm.gs](google-apps-script/createCaptainTeamForm.gs)。標題、說明、欄位組數（`MAX_PLAYERS`）都從 Script Properties 讀，檔案裡沒有任何盃賽專屬內容（D2）。每次送出 POST 一次，`form_type: "team_registration"`，附 `form_response_id` / `submitted_at`
- **欄位**（2026-12 決定）：隊伍名稱；隊長姓名 / Email / 電話 / 性別 / 國籍；隊員 N 姓名 / Email / 性別 / 國籍。**隊長也算隊員**，計入人數。**每位隊員都要 email**。解析在 [lib/forms/teamForm.ts](lib/forms/teamForm.ts)，用「隊長」「隊員 N」前綴比對題目（不能用 `pick()` 的子字串比對，因為每位隊員都有姓名和 Email 題）
- **寫入**：RPC `apply_team_submission()` 在一個交易內建立 `teams`、所有隊員的 `registrations`（`is_active = false`，確認隊伍時才改）和 `team_members`，並自動配對 email 相同、先簽的 waiver。檢查和寫入都在鎖住 tournament 列之後進行，兩筆同時送出也不會都通過。已撤銷 anon 的執行權限
- **同一隊**（2026-12 決定）：隊長 email 相同，**或**隊名相同（忽略大小寫和空白）→ `duplicate_team`，不寫入。同時符合兩支隊伍時無法判斷要取代哪一隊，只能手動處理
- **取代名單**（`duplicate_team` 的「以新名單取代」，2026-12 決定）：保留同一支隊伍（id 不變，賽程不受影響），更新隊名、隊長、`submission_id`；依 email 比對新舊名單：兩邊都有 → 保留報名（waiver 配對不變），更新姓名、性別、國籍；只在新名單 → 新增報名，並配對未配對的 waiver；只在舊名單 → 刪除報名，他的 waiver **不刪**，改回未配對。已確認付款的隊伍保留確認狀態，新隊員直接是 active。只有原因是 `duplicate_team` 時才會取代（`ProcessContext.replaceTeam`），重試 `processing_error` 時即使碰到重複也不會取代
- **取代要 PIN**（會刪除被移除隊員的報名，不可逆）：按「以新名單取代」先呼叫 `action: "preview"`，由同一個 RPC 的試跑模式（`p_dry_run`，不寫入）算出保留 / 新增 / 移除的名單，顯示在 `PinConfirmDialog` 裡（[ReplaceRosterDialog.tsx](app/admin/teams/_components/ReplaceRosterDialog.tsx)）。確認時送 PIN 和主辦看到的三份 email 清單；後端依序檢查：rate limit（`submission-replace:<ip>`，每分鐘 5 次）→ PIN 是本人 → 再試跑一次，和送來的清單比對（`sameReplacementPlan()`），不同就回 409，不取代
- **原因代碼**（[lib/forms/review.ts](lib/forms/review.ts)，2026-12 決定）：
  - `duplicate_team`：可套用（= 取代名單）
  - `email_in_other_team`：不可套用，要先把人從原本的隊伍移除
  - `team_size_out_of_range`：**隊伍照樣建立**，只是列入待處理；主辦修改名單後標記完成。不可套用（套用會建出第二支隊伍）
  - `missing_member_email`、`duplicate_email_in_roster`、`missing_name`（缺隊名、隊長姓名，或某格有資料但沒填姓名）、`wrong_form_for_mode`：都不寫入、不可套用
  - `after_deadline`：報名截止後才送出，不建立隊伍；可套用（「照樣加入」），套用後照常跑下面的檢查。規則見〈D21 已實作〉
  - 檢查順序：表單格式 → 截止時間 → 同一隊 → email 在別隊 → 寫入 → 人數
- **模式不符**：個人模式的部署收到隊伍報名、或反過來，都列為 `wrong_form_for_mode`，不寫入
- **個人模式的流程不碰隊伍模式**：一鍵分隊、取消分隊、個人確認、退回候補、在隊伍間移動球員，這些 API 在隊伍模式回 409（[lib/auth/individualModeOnly.ts](lib/auth/individualModeOnly.ts)）。`/admin/teams` 在隊伍模式是「隊伍審核」，見下一段
- **設定頁**：報名方式、每隊人數上下限（隊伍模式才顯示），隊伍模式下隱藏分隊策略。報名方式的鎖定看兩件事（[lib/registrationMode.ts](lib/registrationMode.ts) 的 `registrationModeLocked()`，回傳鎖住的原因或 null）：已有任何 registrations 或 teams（`hasRegistrationsOrTeams()`，含候補和未確認的），或已到 `registration_opens_at`。兩者都沒有才能切換；開始新一屆清空報名時也會清掉開始時間，所以兩個都會解開。設定頁在欄位下方顯示原因。PATCH route 只在「真的改變」時才查一次 registrations 和 teams 的數量，用資料庫的值再擋一次，回 409 和同一句原因。下限大於上限時回 400
- **隊伍模式的外籍名額**：確認隊伍時檢查，規則是 [lib/foreignQuota.ts](lib/foreignQuota.ts) 的 `teamConfirmForeignIssue()`：`tournament` 範圍 = 已確認隊伍的非台灣人 + 這隊的非台灣人 ≤ 上限，這隊沒有非台灣人時一律不擋；`team` 範圍 = 這隊的非台灣人 ≤ 上限

**D7 隊伍審核已實作**：
- **畫面**（[TeamReviewBoard.tsx](app/admin/teams/_components/TeamReviewBoard.tsx)、[TeamReviewCard.tsx](app/admin/teams/_components/TeamReviewCard.tsx)）：每隊一張卡片，顯示隊名、隊長、人數（上下限之外標琥珀色）、非台灣人數、waiver 已簽 / 總人數（點開看誰沒簽）、是否已確認。未確認的在上、已確認的在下。waiver 未簽齊的隊伍另外列在琥珀色區塊，只提醒。未配對 waiver 的「配對到…」候選名單顯示隊名，也能用隊名搜尋
- **規則**都在 [lib/teamReview.ts](lib/teamReview.ts)（純函式，`tests/teamReview.test.ts`）：
  - 確認付款：人數在上下限之內 + 外籍名額（`teamConfirmForeignIssue()`）。確認後全隊 `is_active = true`，隊伍記錄 `confirmed_at` / `confirmed_by`
  - 取消確認：不需要 PIN。已在賽程裡（未取消的比賽或裁判）的隊伍不能取消確認
  - 新增隊員：不能超過上限；email 已在別隊（或沒有隊伍的報名）就擋下；同 email 的未配對 waiver 自動配對；已確認的隊伍新增的人直接是正式名單。**外籍名額不擋**，team 範圍超過時卡片琥珀色提醒（2026-12 決定）
  - 移除隊員：一般確認對話框，不需要 PIN。刪除他的報名，waiver 改回未配對。可以低於下限（卡片標琥珀色）。**隊長不能移除，要先換隊長**（2026-12 決定）
  - 改隊名：和其他隊同名（忽略大小寫和空白）就擋下，因為報名表的「同一隊」判斷靠隊名
  - 刪除隊伍（退賽）：要 PIN + rate limit（`team-withdraw:<ip>`），刪除全隊報名，waiver 改回未配對。已在賽程裡的隊伍不能刪，要先把它的比賽改成取消、裁判換掉（2026-12 決定）
- **防止同時操作**：API 是 `POST /api/admin/teams/[id]/roster`（`requireUnlockedAdmin()`）。請求帶畫面上看到的狀態（是否確認、隊員 id、隊名、隊長），和 `team_review_snapshot()` 讀到的不同就回 409。規則用這份 snapshot 判斷，再交給 RPC `edit_team()`：鎖住 tournament 列、重算 snapshot，一樣才寫入，否則回 409。所以兩支手機同時新增最後一個名額，只有一支成功。三個 RPC 都已撤銷 anon 的執行權限
- 個人模式的舊 route（刪除報名、改隊名）在隊伍模式回 409，名單只能從這裡改
- **賽程**（2026-12 決定）：
  - 隊伍模式產生賽程只用已確認的隊伍，並把 `num_teams` 寫成已確認隊數；隊數不能平均分組時擋下並說明（`scheduleTeamCountIssue()`）。設定頁的隊伍數在隊伍模式改叫「預計隊數」，只用來估算結束時間
  - 分組依「分組順序」蛇行：主辦在 `/admin/teams` 上下調整，或按「隨機抽籤」（伺服器端洗牌），存在 `teams.seed`（`POST /api/admin/teams/seeds`、RPC `set_team_seeds()`，已確認的隊伍集合變了就回 409）。確認時排到最後，取消確認時清空
- **公開 `/teams`**：隊伍模式只顯示已確認的隊伍，不顯示分類標籤

**D8. 外籍名額**：`foreign_quota_scope` 值為 `none`、`tournament` 或 `team`，搭配一個上限數字。
- `tournament`：同 v1，確認個人時檢查整個賽事的人數
- `team`：確認隊伍時檢查該隊名單；在個人模式下，分隊演算法要把它當成**硬限制**
- 場上同時人數的限制屬於比賽規則，App 不檢查，寫在 `rules_doc_url` 裡
- 「台灣人 / 非台灣人」的分類維持不變，不通用化成任意國籍
- 不做性別相關的規定

**D9. 漏單對帳與手動補件。**
- **對帳**：後台按「與 Google Sheet 對帳」，App 用 **Google service account** 讀取表單的回應試算表，列出「Sheet 有、資料庫沒有」的人，可一鍵補入，並一併顯示雙方的總筆數。每個盃賽要把回應 Sheet 分享給 service account。不採用「發佈成 CSV」，因為 Sheet 裡有個資。
- **手動補件**：後台提供「貼上一列 Sheet 資料 → 新增報名」，用於 Sheet 權限沒設好、或報名來自表單以外管道的情況，取代手寫 SQL。
- 不做「最後收到時間」心跳警告：trigger 完全停擺時它分辨不出原因，而對帳已經能直接回答「誰漏掉了」。

**D9 已實作**：
- 頁面在 `/admin/reconcile`（「對帳與補件」，從後台首頁的「對帳與補件」磚塊或 `/admin/teams` 上方進入。首頁磚塊不呼叫 Google，只是連結）。試算表在賽事設定的「規則與表單連結」填，可以貼整個網址，PATCH route 會取出 ID（[extractSheetId()](lib/google/sheets.ts)）
- **哪幾份試算表**（2026-12 決定）：`registration_sheet_id` 和 `waiver_sheet_id`。隊伍模式的隊伍報名表**沿用 `registration_sheet_id`**（一個部署只會是一種報名方式），沒有新增欄位
- **讀取**（[lib/google/](lib/google/)）：不用 googleapis 套件，用 Node 的 crypto 簽 RS256 JWT 換 token，只要求 `spreadsheets.readonly`。回應分頁用「第一欄標題是 時間戳記 / Timestamp」找，不看分頁名稱。答案讀顯示值（和 Apps Script 的 namedValues 一樣），時間戳記讀序號（serial number），再用試算表本身的時區換成 UTC。讀取失敗時分成：沒設定金鑰、金鑰無效、沒分享（訊息裡附上要分享的 service account email）、ID 錯誤、Sheets API 沒啟用、找不到回應分頁、網路錯誤，每一種都說明怎麼修
- **比對**（[lib/reconcile.ts](lib/reconcile.ts)，2026-12 決定）：回應試算表**沒有 Google 的回應 ID**，所以用時間戳記比對：Sheet 的時間戳記和 `submitted_at`（Apps Script 送的 Google 時間戳記）相差 2 秒內；同一秒有好幾筆時 email 相同的優先，再來是時間最近的。補入過的列用 row key 精確比對（見下面）。結果分成：對上、**Sheet 有、系統沒有**（trigger 沒送到）、**收到了但還沒處理好**（`needs_review`，或停在 `received` 超過 5 分鐘的「處理中斷」，連到待處理清單）、系統多的（手動補件、Apps Script 的測試送出，只顯示數量）。**已忽略的不算問題**（主辦已經決定了），只顯示筆數（2026-12 決定）；卡片的琥珀色只看漏單和還沒處理好的。兩邊的總筆數都顯示。時間戳記換算的已知限制：夏令時間結束那晚 01:00–02:00 重複的一小時一律當成夏令時間，那一小時內的送出可能同時出現在漏單和系統多的（決定不修，見 `serialToIso()` 的註解）
- **一鍵補入和手動補件都走 webhook 的同一條路**：「先存再處理」抽成 [lib/forms/ingest.ts](lib/forms/ingest.ts) 的 `ingestSubmission()`，webhook、`POST /api/admin/reconcile/import`、`POST /api/admin/manual-submission` 三者共用
- **row key**：`sheet:<form_type>:<答案內容的 sha1 前 16 碼>`，不含時間戳記格、不含尾端空白格，存成 `form_response_id`。所以同一列補入兩次（連按、兩支手機、補入後又手動貼）會撞到唯一索引，只存一次。答案完全相同的兩列 key 也相同（同一份內容送了兩次）：其中一列補入後，另一列列成「內容相同的重複送出」（只顯示列號），不算漏單。一鍵補入時瀏覽器只送 key，伺服器重新讀 Sheet，只補還在漏單清單裡的列
- **手動補件**（2026-12 決定）：報名表（隊伍模式是隊伍報名表）和 waiver 都能用。主辦貼上一整列（TSV，支援引號裡的換行；開頭的引號只有在結束引號後面緊接 Tab、換行或結尾時才算包住整格，其他照字面保留），標題列能讀 Sheet 就自動讀，讀不到時請主辦一起貼標題列。時間戳記一律用試算表的時區解讀（主辦自己貼標題列時也會讀試算表）；讀不到試算表時用 `NEXT_PUBLIC_APP_TZ`，預覽會註明是用哪個時區解讀的。預覽時列出「題目 → 答案」和送出時間，並警告：格數不符、時間戳記讀不懂（會用送出的時間）、這一列已經補入過、資料庫已有同一時間的送出。送出時伺服器重新解析，不信任預覽
- 三個 route 都用 `requireUnlockedAdmin()`；對帳每分鐘最多 10 次（每次都會呼叫 Google）

**D10. `waivers` 獨立成表。**
- 每次送出 waiver 就新增一筆，保留原始內容；`registration_id` 可為 null。null 表示未配對（取代 `pending_waivers`），有值表示已配對，並記錄是自動配對（email 相符）還是主辦手動配對
- **配對可以解除**：把 `registration_id` 改回 null，該筆回到未配對清單。解除配對**不需要 PIN**，因為可以復原
- **刪除改為封存**（標記為已忽略，可復原），所以拿掉 PIN 確認
- 報名者是否簽過 waiver **由這張表推導**，移除 `registrations.waiver_signed_at`，避免兩處資料不一致
- 後台每位報名者旁顯示 waiver 狀態，點開可看來源表單、送出時間、配對方式，並有「解除配對」按鈕
- 起因：2026 年主辦把 waiver 配給錯的人，v1 配對時會刪除原始紀錄，最後只能由開發者直接改資料庫

**D10 已實作**：
- 後台操作集中在 `POST /api/admin/waiver/[id]`：`match` / `unmatch` / `archive` / `restore`，都不需要 PIN。每次更新都附帶「預期的目前狀態」當條件，兩支手機同時操作同一筆時，後到的會收到 409
- 只有**未配對**的 waiver 能封存（UI 叫「忽略」）。已配對的要先解除配對，避免一個動作就讓球員悄悄變成未簽
- 簽署狀態的推導在 [lib/waivers.ts](lib/waivers.ts)。`/admin/teams` 透過 `WaiverStore` context 提供給候補分頁、名字彈出視窗（來源、時間、配對方式、解除配對）和未配對清單
- 刪除報名時，trigger `waivers_clear_match` 會把該報名者的 waiver 改回未配對（不然 FK 的 set null 會違反 `waivers_match_consistency`，刪除報名會失敗）
- 備份內容統一由 [lib/backup.ts](lib/backup.ts) 產生，匯出和匯入前快照共用，帶 `format_version: 2`，包含 `form_submissions` 和 `waivers`。匯入時版本不同，會在選完檔案時就擋下

## 賽制

**D11. 可設定分組數。**
- `num_groups`：2 或 4。`group_label` 從 enum 改為文字（A–D）
- 預期最多 12 隊；比賽日通常 9:00 開打，可用到 17:00–18:00，有 2–3 個場地
- 適合的分組數取決於場地數。例如 12 隊、每場 30 分鐘：2 組 × 6 需要 3 個場地（約 16:00 結束），只有 2 個場地的話會打到 19:30；4 組 × 3 用 2 個場地約 15:00 結束。所以**分組數由主辦決定**
- 設定頁顯示**預估結束時間**（從場數、場地數、每場時間換算），讓主辦能事先看出排不下
- 盃賽以交流為主：預賽分組單循環，接著分級淘汰

**D12. 金、銀、銅級。**
- 規則：**各組相同名次區段組成同一級**，每級各自打淘汰賽
  - 2 組 × 6：金級 = 各組第 1–2 名、銀級 = 第 3–4 名、銅級 = 第 5–6 名
  - 4 組 × 3：金級 = 各組第 1 名、銀級 = 第 2 名、銅級 = 第 3 名
  - 2 組 × 4：金級、銀級，沒有銅級（= v1 南加賽制）
  - 2 組 × 3：金級 4 隊，各組第 3 名打一場定名次（= v1 的 6 隊賽制）
- 每級 4 隊：交叉準決賽 → 決賽 + 季軍戰；2 隊：只打一場決賽
- v1 的「排位賽從剩下的隊伍推導」是這個規則在 2 組、最多 2 級時的特例。把 `tournamentFormat.ts` 一般化成「G 組、依名次區段分級」，**延續從數字推導的原則，不要列舉賽制**
- 交叉對戰：2 組時同 v1（金級 A1–B2、B1–A2）；4 組時每級是各組同名次的 4 隊，配對 A–D、B–C（例如金級 A1–D1、B1–C1）。蛇行種子下 A 組是 1 號、D 組是 4 號，等於 1 對 4、2 對 3
- 銅級以下（只有 14、16 隊會出現：2×7、2×8、4×4）不打淘汰賽，依預賽成績排名，例如「13-16 名依預賽成績」，同 v1 處理第 5 名以後的方式（2026-12 決定）
- **顯示名稱用「金級／銀級／銅級」，旁邊標名次**，例如「銀級（5-8 名）」。v1 把「銀盃」改掉是因為球員不熟悉這個說法；「級」加上名次是兩者的折衷

**D13. 淘汰賽裁判預排。**
- 淘汰賽裁判由比賽隊伍負責
- 產生賽程時就依「名次來源」排好，例如「銀級決賽的裁判 = 金級準決賽 1 的敗隊」，並確保那支隊伍在該時段沒有比賽
- 優先順序：同一級、上個時段沒當裁判、下個時段沒有比賽
- 自動填入隊伍時把裁判一起填好；主辦手動改過的不覆蓋
- 排不出來就保持空白，並在後台標示「需要手動指派」，不硬塞一支有衝突的隊伍
- 起因：三級並行時，最後一輪所有隊伍都有比賽，v1「敗隊接著當下一場裁判」的規則會造成衝突

**D13 已實作**：
- 預排在 [lib/scheduler.ts](lib/scheduler.ts) 的 `planKnockoutReferees()`，產生賽程時寫入 `referee_from`；autoFill 用和隊伍相同的規則把它解析成 `referee_team_id`。status route 裡 v1 的「敗隊接著當裁判」已移除
- 候選來源：所有 `group_rank`，以及每場淘汰賽的勝隊 / 敗隊（只能用在那場之後的比賽）。真正的隊伍還不知道，所以檢查都以「可能是誰」為準：一個來源可能上場的時段 = 它直接參加的比賽，加上那些比賽勝隊 / 敗隊後續的比賽；同一時段的兩位裁判不能可能是同一隊。寧可空白，不排可能衝突的
- 排序：**沒有淘汰賽可打的隊伍**（不打的級別、銅級以下）**排在最後**（主辦決定：他們可能預賽結束就離開）→ 同一級 → 上個時段沒當裁判 → 下個時段沒有比賽 → 當裁判次數少 → 敗隊優先於勝隊、勝隊優先於小組名次。同一時段內，有同級選項的比賽先挑，避免沒有同級選項的金級決賽搶走銀級決賽唯一的同級人選
- 主辦手動指派或清成「現場協調」時，referee route 同時把 `referee_from` 清成 null，autoFill 之後就不會再填。寫入也帶 `referee_team_id is null` 和 `referee_from is not null` 條件
- 沒有預排、也沒有裁判的淘汰賽（`needsManualReferee()`）在後台賽程以琥珀色「需要手動指派」標示。公開頁面在裁判確定前顯示來源（「金級準決賽 1 敗者」）
- 測試（`tests/knockoutReferees.test.ts`）：每一種合法設定 × 1–3 個場地，用四種勝負組合實際跑完，檢查裁判從不在自己有比賽的時段執法、同一時段沒有一隊兼兩場，以及所有預排的裁判最後都有填上

## 分隊（個人模式）

**D14. 新增 `balanced` 策略。** 只看技術分數、性別、位置，任意隊數都能用，新盃賽預設使用。報名表的生日和 MBTI 改為選填；設定頁選擇策略時，提示該策略需要哪個欄位，並顯示目前名單中缺少該資料的人數。

**D15. `*_together` 支援任意隊數。**
- 依各類人數**按比例**分配隊數（最大餘數法）。例如 100 人分 10 隊，各類 32 / 28 / 22 / 18 人 → 分到 3 / 3 / 2 / 2 隊
- 每類內部沿用蛇行選秀平衡技術分數
- **隊伍人數最多相差 2 人**，超過就從人數多的類別移人過去，並在分隊結果上標示（例如「水象隊含 2 位風象」）
- 移除 `FIXED_EIGHT_STRATEGIES` 限制，以及改隊伍數時自動切換策略的邏輯

**D16. 技術分數維持現狀**：球員以 D–S 自評，主辦換算成 1–10 分，不另加自評欄位。

**D23. 新增生肖三合與血型兩種分類方式。**（2026-12 決定）
- 分類方式從兩種（星座象、MBTI 氣質）增加為四種，新增：
  - **十二生肖三合**：申子辰水局、亥卯未木局、寅午戌火局、巳酉丑金局。同一局的生肖相差 4 歲
  - **血型**：A、B、O、AB
- 和星座、MBTI 一樣，各有 `*_together`（同類同隊）和 `*_mixed`（每隊混合各類）兩種策略。`grouping_strategy` 新增 `chinese_zodiac_together`、`chinese_zodiac_mixed`、`blood_type_together`、`blood_type_mixed` 四個值。生肖不用 `zodiac_*`，因為那已經是星座象
- **生肖從生日推算**，以農曆新年換年：程式內建歷年農曆新年日期表（1930–2050），生日超出表的範圍時視為缺資料。報名表不新增生肖題目
- **血型是報名表新增的選填題目**。`registrations` 新增 `blood_type`（`A` / `B` / `O` / `AB`，null = 不知道或沒填）。webhook 解析要接受「A型」「a」「AB 型」「不知道」等寫法
- **所有分類策略遇到缺資料的人**（沒填生日、MBTI、血型，或生日超出農曆表）：當作補位，最後分配，補到人數較少的隊伍，並在分隊結果上標示（例如「水局隊含 1 位未填生日」）。不阻擋分隊
- 某一類人數太少、不夠一隊時（例如 AB 型），直接適用 D15 的比例分配和「隊伍人數最多相差 2 人」規則
- 生日超出農曆表的人標示為「無法判斷生肖」，不標「未填生日」（2026-12 決定）
- 血型不在公開頁面顯示（2026-12 決定）。後台照常顯示；星座、MBTI、生肖在公開名單維持顯示
- schema 變更（`grouping_strategy` 新增四個值、`registrations.blood_type`）直接寫進 `0001`（當時新基準尚未上線），並同步 `lib/db/types.ts`、備份、匯入 RPC

**D14、D15、D8、D23 已實作**：
- **分類方式**在 [lib/classifiers.ts](lib/classifiers.ts)：每種是一個純函式「球員 → 類別或 null」加上顯示文字和所需欄位。策略 = 分類方式 × 分法（`strategyParts()`），`balanced` 沒有分類方式。新增分類方式只要在這裡加一項、enum 加兩個值，`teamBalancer` 不用改。生肖在 [lib/chineseZodiac.ts](lib/chineseZodiac.ts)（農曆新年表用 ICU 的農曆產生，並和已知日期核對過），血型解析在 [lib/bloodType.ts](lib/bloodType.ts)
- **分隊引擎** `buildTeams(strategy, players, { teamCount, maxForeignPerTeam })`：洗牌 → together 依 `allocateTeams()`（最大餘數法）分配各類隊數、類內蛇行；mixed / balanced 每類輪流分到該類最少的隊 → 分不到隊的類別、再來是缺資料的人，補到人數少的隊 → 拉平人數（together 差 ≤ 2，其他 ≤ 1，先移缺資料的人）→ 同類交換最佳化 → 外籍上限
- **有分類資料的人比隊數少時**（例如血型策略，大部分人填「不知道」）：每類分到的隊數不超過該類人數，`allocateTeams()` 的總和會小於隊數，剩下的隊伍不屬於任何一類（`home` 為 null），由缺資料的人補滿。標示照常從成員算：全是補位的隊伍顯示「含 8 位未填血型」。以前這種情況會讓 `allocateTeams()` 無窮迴圈（2026-12 修正）
- **together 的技術分數取捨**：同類同隊時，某一類整體偏強，那幾隊就會偏強（例如測試資料裡生肖金局 9 人平均 7.6 分、只分到一隊）。這是「同類同隊」本身的結果，演算法只在類內平衡。測試要求每隊落在「該類平均」到「全體平均」之間 ±1.0
- **標示**（「A 型隊含 2 位 O 型、1 位未填血型」「含 1 位未填 MBTI」）由 `teamNote()` 從**目前的成員**算出，不存進資料庫。所以分隊看板手動移人後立刻更新；產生後才換策略的話，標示會依新策略計算。產生分隊的回應和 toast 也會列出
- 設定頁：9 種策略都能選（任意隊數），下方顯示需要的欄位和正式名單中缺資料的人數（`missingDataCounts()`，生日超出農曆表算在生肖的缺資料裡；標示是「無法判斷生肖」，`missingLabel` 依每位球員判斷）。改隊伍數不再自動切換策略
- **D8 的欄位名稱**：沿用 `max_non_taiwanese`，範圍欄位叫 `non_taiwanese_scope`（不是設計裡寫的 `foreign_quota_scope`）。預設 `none`
  - `team`：所有策略都把每隊上限當硬限制。外籍人數 > 上限 × 隊數時直接回 400 並說明；否則先同類交換、再跨類交換、最後在人數限制內移人，還是排不出來就回錯誤，不會產生超過上限的隊伍
  - 確認報名（RPC `confirm_registration()`，`0007`）：只有 `tournament` 會擋；`team` 和 `none` 不擋。v1 不看範圍，新預設（`none`、上限 0）會擋下所有外籍球員
  - `/admin/teams` 上方的「非台灣」計數：`tournament` 顯示 現在/上限 並變色；`team` 顯示人數和「每隊 ≤ N」；`none` 只顯示人數
- 分隊看板和公開隊伍名單的球員標籤依策略的分類方式顯示（火象、NF、水局、A 型），`balanced` 不顯示；看板上缺資料的人顯示「缺」。公開名單在血型策略時不顯示標籤（[PublicTeamRoster.tsx](app/teams/_components/PublicTeamRoster.tsx)）。人數差異的警告：together 超過 2 才顯示
- 測試：`tests/teamBalancer.test.ts` 跑 9 種策略 × 4–16 隊 × 有無外籍上限 × 有無缺資料，檢查人數差、技術分數、外籍上限、比例分配和標示；`tests/classifiers.test.ts` 檢查農曆新年前後一天，並用 `Intl.DateTimeFormat("en-u-ca-chinese")` 逐日比對整張農曆新年表（1930–2050 每年 1–3 月）；`tests/zodiac.test.ts` 檢查 12 個星座分界的前後一天

**報名確認與分隊（個人模式，2026-12 修改）**：
- **確認報名**（`POST /api/admin/registration/[id]/confirm`）：route 只檢查 waiver，人數上限和外籍名額交給 RPC `confirm_registration()`（`0007`），在鎖住 tournament 列之後才數。以前是先數再寫，兩位主辦同時確認、或一位主辦在候補名單連續按「確認」，都會超過上限（本機用 5 個同時的確認重現過）
- **一鍵分隊、取消分隊**：**有任何比賽 live 或 finished 之後兩者都不能做**（route 和 RPC 都回 409「比賽已開打，不能重新分隊。要調整請用未分隊、移動球員」，頁面停用兩個按鈕並顯示同一句說明）。以前會連同比分和計分修改紀錄一起刪掉。開打前照舊會清空尚未開打的賽程。寫入走 RPC `replace_teams()`（[lib/replaceTeams.ts](lib/replaceTeams.ts)）：一個交易、鎖住 tournament 列，請求帶畫面上看到的隊數（`expectedTeamCount`），和資料庫不同就回 409，所以兩支手機同時按時只有一支成功；中途失敗全部 rollback。已有隊伍時要 PIN 的規則不變
- **候補排序**（2026-12 決定）：依「手續完成的時間」，也就是報名和 waiver 兩者中**較晚**的那個，先完成兩份表單的人在前。以前取較早的，很早報名、很晚才簽 waiver 的人會排到前面
- **尚未簽 waiver 的報名**（2026-12 決定）：候補分頁下方收合的「尚未簽 waiver（N）」清單（[UnsignedList.tsx](app/admin/teams/_components/UnsignedList.tsx)），列出姓名、email、報名時間，依報名時間排序。主辦可以照名單提醒他們簽 waiver，重複或放棄的報名可以刪除（同一個刪除報名的 API，要 PIN）。以前這些報名不在任何清單上，只能寫 SQL 刪除
- **分隊看板的外籍人數**（2026-12 決定）：每隊統計列出「非台灣 N」（有才顯示，三種範圍都顯示）。`team` 範圍超過每隊上限時，人數變琥珀色並在卡片上提示「非台灣 3 人，超過每隊上限 2 人」。手動移動不擋：一鍵分隊保證不超過，手動調整由主辦自己決定
- **個人報名表**（[google-apps-script/createForm.gs](google-apps-script/createForm.gs)）：標題、說明從 Script Properties 讀，檔案裡沒有盃賽專屬內容。題目：姓名、暱稱、Email、電話、性別、國籍、場上位置、技術自評（S–D，伺服器不讀，主辦看回應試算表換算成 1–10 分），選填的生日、MBTI、血型。`TOURNAMENT_ID` 不再必填。`tests/formParse.test.ts` 從腳本讀出所有題目標題，用 `extractRegistration()` 解析一次，標題改了或別名少了都會失敗
- **生日解析**（`parseBirthday()`）：不存在的日期（2/30、4/31、非閏年的 2/29）和小於 100 的年份回 null，不再滾到下個月或讀成 19xx 年。這種日期不會改變星座或生肖（分界都不在月底），但存下來的生日是錯的；回 null 後分隊標示會顯示「未填生日」，主辦才會去查

## 後台管理

**D17. 「開始新一屆」，由主辦自己執行。**（2026-12 修改：配合 D2，「新一屆」幾乎都是換盃賽）
1. **強制先下載備份**：下載成功前，下一步的按鈕無法點選。伺服器同時存一份快照到 `import_backups`
2. **填新的賽事名稱和年份**。年份預填今天的年份（`NEXT_PUBLIC_APP_TZ`），可以和目前相同（北加 2027 之後是南加 2027），不能早於目前；名稱不能空白；名稱和年份不能和目前完全相同
3. 選擇清空項目。預設**清空**：報名、waivers、隊伍、比賽、比分、公告，以及上一個盃賽的場地與餐廳、規則與表單連結（含回應試算表 ID）、主題色和 logo；預設**停用其他管理員**。主辦可以取消勾選（同一個盃賽的下一屆）。預設**保留**：賽制、場地數、比賽時間
4. 報名開始 / 截止時間和比賽日清空，強制重新填寫
5. 輸入自己的 PIN，再輸入**目前的**賽事名稱確認
6. tournament 的 id 不變（D1）
- 取代 `scripts/wipe-tournament-data.sql`
- 原本是「年份自動加 1、設定預設保留」。在一個部署輪流給兩個盃賽用（D2）之後，這會造成：北加換南加時年份變成隔年；新盃賽的首頁「報名」連結還是上一個盃賽的表單；對帳頁讀上一個盃賽的回應試算表，把整份名單列成漏單而且可以一鍵補入；上一個盃賽的主辦還能登入看新盃賽的個資

**D17 已實作**：
- 頁面在 `/admin/new-season`，從賽事設定頁最下方的「開始新一屆」進入。API：`POST /api/admin/new-season`；RPC `start_new_season()`（已撤銷 anon 的執行權限）。`scripts/wipe-tournament-data.sql` 已刪除
- 「下載備份」是前端的關卡：`downloadBackup()`（[ExportButton.tsx](app/admin/settings/_components/ExportButton.tsx)，下載本身是 [lib/downloadFrom.ts](lib/downloadFrom.ts)，失敗時拋出錯誤）成功產生檔案前，步驟 2–5 都無法操作。真正的保障在伺服器：先用 `snapshotBeforeChange()` 存一份到 `import_backups`，失敗就中止，和匯入相同。這份快照可以直接用匯入還原（已驗證）
- **新名稱和年份**：規則在 [lib/newSeason.ts](lib/newSeason.ts) 的 `newSeasonIssue()`（`tests/newSeason.test.ts`），route 先檢查，RPC 再檢查一次（`bad_year`、`blank_name`、`unchanged`）。名稱去頭尾空白、連續空白視為一個後存入。確認頁顯示「賽事名稱：舊 → 新」「年份：舊 → 新」
- 可選擇清空：報名資料（含表單送出紀錄、waiver）、隊伍、賽程與比分、公告。**清空報名會連帶清空隊伍，清空隊伍會連帶清空賽程**，規則在 [lib/newSeason.ts](lib/newSeason.ts)，RPC 裡再強制一次
- 「場地與餐廳資訊」「規則與表單連結（含回應試算表 ID）」「主題色和 logo」預設清空（`DEFAULT_RESET`），可取消勾選。賽制、場地數、比賽時間一律保留，之後在設定頁修改
- 「停用其他管理員」預設選取（`DEFAULT_DISABLE_OTHER_ADMINS`，停用而非刪除，同 D18），執行者自己一定保留
- 一律清空：報名開始 / 截止、比賽日，以及**隊伍公開時間**（去年的時間已經過了，不清掉的話新的隊伍一產生就會公開）
- 「強制重新填寫」的做法：設定頁新增獨立儲存的「日期」區塊（[SeasonDatesForm.tsx](app/admin/settings/_components/SeasonDatesForm.tsx)），有空白時顯示琥珀色提醒。不阻擋其他操作。日期分開儲存，是因為開始新一屆會清空它們，主辦接下來就是要填這幾個
- 確認方式：自己的 PIN + 輸入目前的賽事名稱（去頭尾空白、連續空白視為一個）。請求帶「頁面上看到的名稱和年份」，RPC 鎖住 tournament 列後比對，重複送出或兩位主辦同時執行時，後到的回 409，不會清空兩次。只比年份不夠（同一年換盃賽時年份不變），所以名稱和年份至少要改一個，第一次成功之後兩者就對不上了。route 先檢查「畫面已過期」再檢查輸入的名稱，重複送出才會顯示「已有人開始新一屆」而不是「名稱不相符」
- RPC 的新參數（`p_new_name`、`p_new_year`、`p_expected_name`，`0006`）都有預設值 null：還沒部署的舊程式不帶它們時，照舊是年份加 1、名稱不變、只比年份

**D18. Admin 管理。**
- **不分角色**，所有 admin 權限相同
- 後台可以**新增**（名稱 + PIN，操作者要輸入自己的 PIN 確認）和**停用** admin
- **停用而不刪除**，保留 `confirmed_by`、`score_edits.admin_id`、`import_backups.created_by` 的紀錄
- 停用後**立即失效**：每次寫入都要檢查 session 中的 admin 是否仍然有效，不再只看 cookie
- PIN **至少 6 位數**（v1 是 4 位）且**不得和現有 admin 重複**；重複時拒絕，但不透露和誰重複
- 不能停用自己，也不能停用最後一位有效的 admin
- 主辦可以修改自己的 PIN（輸入舊 PIN + 新 PIN）

**D18 已實作**：
- 頁面在 `/admin/admins`，從賽事設定頁的「管理員與 PIN」進入。API：`POST /api/admin/admins`（新增）、`POST /api/admin/admins/[id]/disable`、`POST /api/auth/change-pin`，三者共用 `admin-mgmt:<ip>` 限流（每分鐘 5 次）
- **停用立即失效的做法**：[getAdminSession()](lib/auth/getSession.ts) 每次都查一次該 admin 是否仍有效，無效就把 session 當成未登入。所有 route 和頁面本來就經過它，所以不必逐一修改。查詢失敗時放行（同限流的理由：資料庫掛掉時本來就寫不進去）
- `proxy.ts` 只檢查 cookie 是否存在，所以**後台頁面一律呼叫 `requireAdminPage()`**，未登入或已停用就導回登入頁，鎖定時導到 `/admin/score`（見〈權限與安全〉）。新增後台頁面時要記得加
- 「不能停用自己 / 最後一位」在 RPC `disable_admin()` 裡檢查，鎖住 `admins` 表，避免兩位主辦同時停用對方而一個都不剩。已撤銷 anon 的執行權限
- **停用也要輸入 PIN**：後台沒有「重新啟用」，停用後只能重新新增，所以比照不可逆操作
- 新 PIN 的規則在 [lib/auth/pinRules.ts](lib/auth/pinRules.ts)：6–12 位數字。重複檢查也會比對已停用的 admin。v1 的 4 位數 PIN 仍可登入
- `scripts/hash-pin.mjs` 只在沒有任何人能登入時使用（例如剛建好的資料庫），規則同上

## 資料模型

**D19. 名次戰開關每級各自設定。**
- `tournaments.tier_options jsonb`，例如 `[{"tier":"silver","play":true,"third_place":false}]`，由 Zod 驗證。每級兩個選項：「是否進行」（金級固定進行）和「是否打季軍戰」；沒有列出的級別使用預設值（進行、打季軍戰）
- 不打的級別**依預賽成績排名並顯示**，例如「9–12 名依預賽成績」。各組同名次的隊伍互相比較時，因為每組隊數相同，直接沿用原本的 tiebreak
- 設定頁每級顯示一列，切換開關時預估結束時間即時更新
- 取代 v1 的 `skip_third_place` / `skip_silver_bracket` / `skip_silver_third_place`，這三個開關就是 D19 在兩級時的特例
- 理由：實際的取捨通常是「金級完整打完，下面的級別精簡」，共用一組開關無法表達

**D11、D12、D19 的賽制推導已實作**（只有 `lib/tournamentFormat.ts`）：
- `deriveFormat({ numTeams, numGroups, groupRounds, tierOptions })` 回傳各級的名次區段、名次範圍、參賽來源、場次（含 D20 形狀的 `group_rank` / `winner` / `loser` 來源）、銅級以下的「依預賽成績」區段，以及總場數。`TierOptionsSchema` 驗證 `tier_options`。顯示文字（`describeFormat()`、`tierLabel()`）已搬到 [lib/matchLabels.ts](lib/matchLabels.ts)
- 規則只有一條：每級從每組取 4/G 個名次；2 組且組內隊數為奇數時，最後剩下的一個名次組成 2 隊的級別
- v1 的 `tournamentShape()` / `FormatSettings` / `TournamentShape` 已刪除（D20 那一步）。`formatOfTournament(row)` 從 tournaments 列推導，設定無效時回 null，給頁面用
- `teamCountOptions` / `isValidTeamCount` / `clampTeamCount` / `maxConcurrentMatches` / `refereeCoverage` 多了 `numGroups` 參數（預設 2）。`minSlotCount(format, courts)` 已支援 G 組
- **設定頁**：分組（2 / 4 組）可選，隊伍數選項跟著變（換組數時自動改成最接近、能平均分組的隊數）；每級一列「進行」「季軍戰」勾選（金級固定進行，2 隊的級別沒有季軍戰）。`tier_options` 只存和預設不同的項目。PATCH `/api/admin/tournament/[id]` 會用 `isValidTeamCount()` 檢查隊伍數能不能平均分組（沒送的那一半讀資料庫的值），不合格回 400。跨欄位規則（人數上下限、分組、外籍名額、報名開始早於截止）都在 [lib/tournamentSettings.ts](lib/tournamentSettings.ts) 的 `settingsIssue()`（`tests/tournamentSettings.test.ts`）。**大表單只送出改過的欄位**（和頁面載入時的值比較）：舊畫面儲存時不會把別人剛改的值（例如關掉的「開放球員緊急廣播」、產生賽程時寫入的 `num_teams`）蓋回去
- **預估結束時間**（D11）：`estimateDayEnd(format, courts, duration, startTime)` = 開打時間 + `minSlotCount` × 每場長度，不計休息。超過 `LATE_FINISH_MIN`（18:00）時整塊變琥珀色並提示怎麼縮短。用尚未儲存的值即時計算
- **開打時間**：新增 `tournaments.day_starts_at time`（null = 09:00，主辦決定加在設定頁並存進資料庫）。產生賽程的預設開始時間 = 比賽日 + 開打時間。開始新一屆時保留

**D20. 比賽位置與隊伍來源結構化。**
- `matches` 用 `stage`（group / knockout）+ `tier`（gold / silver / bronze）+ `round`（semifinal / final / third_place）+ `slot`（同一輪的第幾場）表示位置，取代 `phase` enum。`tier`、`round` 用 enum（集合小且概念固定），`slot` 用整數
- 隊伍與裁判的來源用 jsonb：`team_a_from`、`team_b_from`、`referee_from`，例如 `{"type":"group_rank","group":"A","rank":1}`、`{"type":"winner",…}`、`{"type":"loser",…}`，由 Zod 驗證
- **autoFill 改成一條通用規則**：來源是 `group_rank` 的空位，在小組賽結束後填入；來源是 `winner` / `loser` 的空位，在該場結束後填入。不再逐種場次寫分支
- **顯示文字由結構產生**，不存進資料庫，也不拿來比對。移除 `team_a_source` / `team_b_source`
- D13 的裁判預排用 `referee_from` 表示
- 檢視頁（D5）的轉換函式把 v1 的 `phase` 和來源文字換成新結構
- 理由：v1 的 autoFill 用 `team_a_source === "A 組 #1"` 判斷場次，改顯示文字就會破壞晉級；多級、多組之後字串組合會大量增加

**D20 已實作**（含 scheduler 和 autoFill）：
- **scheduler**（[lib/scheduler.ts](lib/scheduler.ts)）吃 `deriveFormat()` 的結果，產生 `stage` / `group_label` / `tier` / `round` / `slot` 和 `team_a_from` / `team_b_from`，2 組和 4 組都能用。測試把每一種合法設定（2 組 4–16 隊、4 組 8–16 隊、各種 `tier_options`）的場次和 `deriveFormat()` 宣稱的逐一比對
- **蛇行種子**一般化成 `seedIntoGroups(ids, G)`：4 組是 A B C D D C B A …，A 組拿 1 號、D 組拿 4 號種子，A–D、B–C 的交叉對戰才等於 1 對 4、2 對 3
- 淘汰賽分兩波：只靠小組排名的場次（各級準決賽、2 隊級別的那一場）先打，等準決賽結果的後打；同一波內金級優先
- **autoFill**（[lib/autoFillKnockout.ts](lib/autoFillKnockout.ts)）：純函式 `planKnockoutFills()` 加上寫入的 `advanceBracket()`。status route 每次改狀態、取消、還原、同分決定之後都整個跑一次，不管是哪一場。小組賽是否結束由規則本身檢查，不信任呼叫端（取消最後一場預賽也會結束預賽，四強隨即填入）。兩邊分開判斷；寫入時帶 `team_x_id is null` 和 `team_x_from is not null` 條件，讀取後才被手動改的也不會被覆蓋。讀回的來源用 `SourceSchema` 驗證，不合格就不填
- **手動指派淘汰賽隊伍**（2026-12 決定）：賽程頁每場 pending 的淘汰賽，兩邊各有「指派隊伍」選單（[KnockoutTeamPicker.tsx](components/admin/KnockoutTeamPicker.tsx)，`POST /api/admin/schedule/match/[id]/team`，`requireUnlockedAdmin()`，不需要 PIN）。做法和裁判一樣：寫入隊伍時把那一邊的 `team_x_from` 清成 null，代表手動，autoFill 和下面的清除都不碰它。選「清除（待定）」時隊伍和來源都清成 null，畫面顯示「待定」。不能選另一邊同一隊；同一時段已在別場上場的隊伍只標示、不阻擋；隊伍模式只列已確認的隊伍。寫入帶 `status = 'pending'` 條件。用途例如：準決賽因退賽取消，把留下來的隊伍指派進決賽
- **結果收回**（2026-12 決定）：比賽從 finished 改回其他狀態（或改了勝方）、或 canceled 還原成 pending 時，`planUnfills()` 列出依這場結果填入的格子：淘汰賽是來源為這場勝者 / 敗者的格子，預賽是同組 `group_rank` 來源的格子（其他組的名次不變），裁判是 `referee_from` 指向這場或同組名次的。沒有來源（手動指派）的不算。受影響的比賽還沒開打（pending、canceled）就清回 null，status route 和還原 route 寫完狀態後清除，再跑 autoFill 重新填；已經 live 或 finished 的比賽：有隊伍是依這場結果填的，就回 409 並列出是哪幾場，不改狀態；只有裁判是依這場結果填的，不擋也不清（裁判已經在執法，事後換掉沒有意義，擋下反而讓主辦改不了比分，例如金級決賽進行中、裁判是銀級準決賽 1 敗者時，仍可修正銀級準決賽 1）。已知不處理的時間差：一支手機剛結束、另一支同時改回 live，前者的 autoFill 可能在清除之後才寫入舊結果（要放進同一個 RPC 才能完全避免，見 `applyUnfills()` 的註解）
- **取消 / 還原單場**：更新帶 `status = 'pending'` / `'canceled'` 條件，沒更新到就回 409；取消後跑 autoFill
- 淘汰賽裁判：見〈D13 已實作〉
- **顯示文字**在 [lib/matchLabels.ts](lib/matchLabels.ts)：`sourceLabel()`（「A 組 #1」「金級準決賽 1 勝者」）、`matchLabel()`（「預賽 A 組」「金級準決賽」）、後台計分用的 `rawMatchLabel()`（「group A」「silver semifinal 1」）。Bracket、ScheduleList、計分頁、CSV 都改用它們
- **D12 用語**：級別標題「🥈 銀級（5-8 名）」；金級以下的決賽 / 季軍戰用名次命名（「銀級 5-6 名」「銀級 7-8 名」），金級維持「決賽」「季軍戰」；沒打季軍戰時「並列第 7 名」。每個級別以上都剛好 4 隊，所以名次起點固定是 1 / 5 / 9，不需要 format
- **Bracket** 的分級從**已產生的比賽**推導（`formatOfSchedule()`），不看設定，因為產生賽程後改設定不會改變賽程。不打的級別和銅級以下依位置顯示「9-12 名依預賽成績」，預賽結束後列出隊伍和名次（`placementBands()`：每個名次各組互比，用原本的 tiebreak，#3 全部排在 #4 前面）
- **排名頁**固定三個分頁：賽程 / 預賽 / 淘汰賽。4 組時一組一個分頁會變成 6 個分頁，手機上太擠，所以各組疊在「預賽」裡，超過 2 組時上方有跳到各組的按鈕
- **有任何比賽 live 或 finished 之後就不能重新產生賽程**（2026-12 決定）：generate route 在刪除之前檢查，回 409；賽程頁也依同樣條件停用按鈕並說明。開打後要調整，用取消 / 還原單場、改裁判、指派淘汰賽隊伍。重新產生時刪除全部 pending / canceled 的比賽再整套重建，所以不會撞到 `matches_knockout_position` 唯一索引，也不會出現重複對戰（以前保留 finished 的比賽：有 finished 的淘汰賽時，刪除已經執行、插入才失敗，賽程只剩打完的場次；已打完的預賽會多一套重複對戰）

**D21. `form_submissions` 記錄所有表單送出。**
- webhook 收到每一筆送出（個人報名、隊伍報名、waiver），**都先原樣存入再處理**，並記錄結果：
  - `applied`：已寫入報名、隊伍或 waiver
  - `needs_review`：需要主辦處理，附原因代碼，例如 `duplicate_team`、`email_in_other_team`、`email_shared`、`after_deadline`、`parse_error`。完整清單和意思在 [lib/forms/review.ts](lib/forms/review.ts) 的 `REVIEW_REASON_LABEL`，可套用的在 `FORCEABLE_REASONS`
  - `ignored`：主辦決定忽略（可復原）
- **待處理清單 = `needs_review` 的篩選結果**。主辦可以：「套用」（例如以新名單取代舊名單）、「忽略」、「手動處理後標記完成」。新增待處理狀況只需要加一個原因代碼
- 解析失敗也要先存下來，不再只回錯誤給 Apps Script，讓資料只剩 Sheet 上那一份
- 對帳（D9）可以分辨兩種故障：**Sheet 有、`form_submissions` 沒有** → trigger 停擺；**`form_submissions` 有、但不是 applied** → 處理出錯
- `registrations`、`waivers` 用 `submission_id` 指回原始送出，移除 `registrations.raw_form_payload`
- 含個資，RLS 只開放 service role；D17「開始新一屆」時一併清空

**D21 已實作**：
- 解析是純函式，在 [lib/forms/parse.ts](lib/forms/parse.ts)；處理在 [lib/forms/process.ts](lib/forms/process.ts)；原因代碼與可套用的原因在 [lib/forms/review.ts](lib/forms/review.ts)
- webhook 在 [app/api/form-webhook/route.ts](app/api/form-webhook/route.ts)；後台操作在 `POST /api/admin/submissions/[id]`（apply / ignore / resolve / reopen）；`/admin/teams` 的「待處理表單」區塊
- **webhook 不信任 payload 的 `tournament_id`**，一律使用這個部署唯一的 tournament（D1），所以資料庫重建後 Apps Script 的舊 UUID 不會讓所有送出失敗
- 只有「存入失敗」會回 5xx 讓 Apps Script 重試；存入成功後一律回 200
- 狀態停在 `received` 超過 5 分鐘的紀錄視為「處理中斷」，出現在待處理清單
- email 一律轉小寫、用等號比對（v1 用 ILIKE，email 裡的 `_` 會被當成萬用字元）
- 沒有 email 的 waiver 也會建立紀錄（未配對），不再被拒絕
- **webhook 的外層欄位**（[lib/forms/envelope.ts](lib/forms/envelope.ts)）：除了 `responses`，每個欄位都接受「沒有這個欄位」和 `null`（Apps Script 沒設定的 Script Property 會送 `null`，`testOnFormSubmit` 的 `form_response_id` 也是 `null`）；`form_response_id` 是空字串時當成沒有。以前只接受字串，隊伍報名表沒設 `TOURNAMENT_ID` 時每一筆都變成 `parse_error`
- **重送和編輯的去重 key**（2026-12 決定）：Apps Script 的 `responseId_()` 送「Google 的回覆 ID + ':' + 送出時間的毫秒數」。重試時兩者不變，撞到唯一索引就略過；**編輯過的回覆 ID 不變但送出時間會變**，所以是新的一筆。只用回覆 ID 的話，編輯會被當成重試丟掉。`googleResponseId()`（[lib/forms/envelope.ts](lib/forms/envelope.ts)）取 key 最後一個 `:` 前面那段，同一份回覆的每個版本都相同；對帳補入的 `sheet:…` key 和沒有 key 的不算。編輯後：個人報名同 email → 更新（**來自同一份回覆時，姓名不同也直接更新**，見 `email_shared`）；隊伍 → `duplicate_team`；waiver → 新增一筆，**同一份回覆的舊 waiver 如果還沒配對，自動標成已忽略**（`archived_by` 為 null，可復原；detail 會寫「自動忽略」），例如修正打錯的 email 後，舊的那筆不會留在未配對清單。已配對的舊 waiver 不動，同一人會有兩筆已配對的 waiver（任一筆都算已簽）。對帳時試算表那一列的時間戳記會變成編輯時間，對上編輯那一筆，原本那筆歸在「系統多的」
- **原因代碼 `email_shared`**（個人模式，2026-12 決定）：email 已有人報名、但姓名不同（去頭尾、連續空白視為一個、不分大小寫，`sameName()`），**而且既有報名不是來自同一份 Google 回覆**（比對既有報名的 `submission_id` 那筆送出的 `googleResponseId()`；編輯會更新 `submission_id`，所以連續編輯也對得上）→ 不覆蓋，列入待處理，detail 列出兩個姓名。同一份回覆的編輯是本人改名字，直接更新。可套用，按鈕是「照樣更新」（照原本的方式更新既有報名）；不同人共用信箱時請後來的人換 email 重報，再忽略這筆。姓名相同時照舊直接更新
- **套用只跳過該原因的檢查**：`ProcessContext.overrides` 是主辦正在套用的原因代碼，`possible_duplicate` / `email_shared` / `duplicate_team` / `after_deadline` 只在套用自己時才被跳過。重新套用 `processing_error` / `stuck` 是單純重跑，所有檢查照常（以前的 `force` 會跳過全部，重試一筆出錯的報名可能悄悄覆蓋別人）。唯一的例外是已經接受過的截止時間，見下一點
- **原因代碼 `after_deadline`**（個人報名和隊伍報名，2026-12 決定）：送出時間晚於 `registration_closes_at` 的報名，原始內容照樣存下來，但不寫入 registrations / teams，列入待處理（標籤「截止後才送出」，detail 寫送出時間和截止時間，以 `NEXT_PUBLIC_APP_TZ` 顯示）。理由：表單常常忘了關，截止後的報名會直接進候補或隊伍名單
  - **時間**：用 Google 表單的送出時間（`submitted_at`），沒有時才用伺服器收到的時間（`received_at`）。剛好等於截止時間不算；`registration_closes_at` 是 null 時不檢查。用送出時間的理由：對帳補入的漏單和手動補件常常在截止後才進來，但當初是截止前送出的，照常寫入。判斷是純函式 `submittedAfterDeadline()`（[lib/forms/deadline.ts](lib/forms/deadline.ts)）
  - **waiver 不檢查**，照常處理和自動配對：晚簽的 waiver 仍然有效
  - **截止前送出、截止後才編輯的回覆**：編輯版的送出時間是編輯時間，一樣列入待處理，原本的報名不變
  - **檢查順序**：表單格式（`parse_error`、`wrong_form_for_mode`、缺欄位）→ 截止時間 → 其他檢查（同 email、同一隊…）。表單本身有問題時，「照樣加入」也修不好，所以先說真正的問題；同 email、同一隊這些檢查要等主辦決定收這筆之後才有意義，套用後照常執行
  - **套用**：按鈕「照樣加入」，`overrides = "after_deadline"`。套用後可能停在另一個原因（隊伍撞到既有隊伍 → `duplicate_team`、個人撞到 `email_shared`），同一筆繼續列在待處理、換成新原因。為了不讓兩個原因互換（主辦套用 `duplicate_team` 時截止檢查又把它變回 `after_deadline`），套用 `after_deadline` 時在寫入結果的同一次 update 裡記下 `form_submissions.deadline_waived_at`（`outcomePatch()`；結果是 applied、另一個原因或 processing_error 都寫）。之後的每次重跑（套用其他原因、重試 `processing_error` / `stuck`）看到有值（`ProcessContext.deadlineWaived`）就跳過截止檢查；沒接受過的，截止檢查照常。復原（reopen）不清掉它
  - **只記截止時間，不做成通用的「已套用原因」清單**：`duplicate_team` 刻意每次都要預覽和 PIN（取代會刪除被移除隊員的報名），重試 `processing_error` 時也不取代。通用清單會讓重試在沒有 PIN 的情況下取代名單
  - 三個進件管道（webhook、對帳一鍵補入、手動補件）都走 `ingestSubmission()`，行為相同。手動補件的預覽：時間戳記在截止後時警告「這一列在報名截止後送出，會列入待處理」；時間戳記讀不懂（會用送出的時間）時，提醒截止後送出的會列入待處理
  - 主辦延後截止時間後，已經列入的不會自動處理，照樣手動套用
- **較舊的送出不覆蓋較新的資料**（2026-12 決定）：對帳補入的漏單可能比已經寫入的資料舊（trigger 停擺時有人重填成功，之後才補入第一次的那列）。個人報名：同 email 已有報名時，比較既有報名的 `submission_id` 那筆送出和這筆送出的 `submitted_at`，這筆比較舊就不更新、不改 `submission_id`，回 applied 並寫明「這筆比既有報名的送出舊，沒有覆蓋」；這個檢查在 `email_shared` 之前，姓名不同也一樣。waiver 的自動配對照常。任一邊沒有 `submitted_at` 時照舊更新。隊伍報名：仍然列成 `duplicate_team`，但 detail 和「以新名單取代」的確認對話框會標示「這份名單比目前的隊伍名單舊」和兩個送出時間
- **重新套用不重複寫入**：個人報名先查 `registrations.submission_id = 這筆送出`，有就直接回 applied（waiver 和隊伍本來就有同樣的檢查）。沒有 email 的報名停在「處理中斷」再套用時，才不會多一筆
- **Apps Script 失敗時拋出錯誤**：五支 `.gs` 重試 3 次仍失敗、或回應是 401（secret 錯誤，不重試）時 `throw`，Google 把這次執行記成失敗並寄通知信給安裝 trigger 的人（預設每天彙整，README 建議改成立即）。以前只寫 log，執行紀錄顯示成功，不會有任何通知
- 姓名用 `pickName()`：先跳過標題符合暱稱別名的題目，找不到才退回全部題目（標題「姓名（中文或英文名）」也含暱稱別名「英文名」）。所以暱稱題排在姓名題前面也不會被當成姓名

**D22. 保留匯入 RPC**，用途限定為「同一個 `format_version` 的備份還原」，作為比賽當天資料出問題時的退路。不同版本的舊備份只能用檢視頁（D5）查看。
- 匯入**保留**計分修改紀錄（`score_edits`）中比賽仍然存在的部分（2026-12 決定，`0006`）。比賽當天要還原，往往正是在追查比分為什麼錯的時候，不能讓還原把能解釋原因的紀錄一起刪掉。細節見〈備份與還原〉

## 排名與外觀（2026-12 追加）

**D24. 預賽排名的同分處理。**（參考 FIVB 和美國業餘賽事的規則）
1. 勝場數
2. 只有兩隊同勝場：看兩隊對戰的勝負
3. 三隊以上同勝場：只計這幾隊彼此之間的比賽，依序比**彼此之間的勝場**、局數比、得失分比；分出部分名次後，剩下仍同分的如果只剩兩隊，看兩隊對戰的勝負，三隊以上進第 4、5 步（2026-12 修改：原本不比彼此之間的勝場。限時預賽可以 1:1 靠總得分取勝，例如 A 都以 1:1 贏 B 和 C、B 以 2:0 贏 C 時，只比局數比會把 B 排在 A 前面；三局兩勝、沒有限時的比賽兩種做法結果相同）
4. 局數比（勝局 ÷ 敗局）
5. 得失分比（得分 ÷ 失分）
6. 仍然同分：由主辦現場決定（抽籤、加賽、猜拳等），App 只記錄結果順序。不再用隊伍 id 排序（v1 的做法，等於沒有規則）
- **不用總得分或總勝局數**：打滿三局的比賽會累積較多分數和局數，對這些隊伍有利（2026 南加用總得分決定晉級，發現這個問題）。正式規則都用比值
- 比值的分母是 0（沒有輸過任何一局或一分）時視為無限大。v1 把它算成等於分子，結果局數 4:0 的隊伍排在 5:1 後面
- 只計 finished；canceled 不計。棄權在計分頁用「棄權」按鈕記錄，寫成 25:0、25:0，排名時就是一般的 2:0（見〈計分〉）
- **不同組之間的比較**（例如 4 組時排各組第 2 名的種子順序、「依預賽成績」排名的區段）沒有交手紀錄，跳過對戰勝負，只比勝場、局數比、得失分比
- 歷屆紀錄頁（D5）：格式版本 1（2026）的備份**依當年規則**排名（2026-12 決定）。用 D24 重算的話，2026 年 8 個淘汰賽位置有 6 個會和當年實際晉級不同（兩組各有兩對同勝場，對戰勝負反轉其中三對）

**D24 已實作**：
- 規則在 [lib/ranking.ts](lib/ranking.ts)：`buildStandings(teamIds, results, { rule, tieOrders })`。每一列帶 `tie`：所有條件都相同時是 `{ teamIds（排序後的集合）, decided }`，否則 null。比值用 `ratio()`，分母為 0 視為無限大、0:0 為 0；比較用大小比較而不是相減（`Infinity - Infinity` 是 NaN）
- 第 3 步的迷你表依序比彼此之間的勝場、局數比、得失分比（只改現行規則，2026 備份用的 `rule: "v1"` 不變）。「剩下仍同分」：迷你表分不開的部分，剛好兩隊就看對戰，三隊以上直接進第 4、5 步（不在剩下的隊伍之間重算迷你表）
- 跨組（`placementsByGroupRecord()`，「依預賽成績」的區段）跳過第 2、3 步。目前 4 組時各級的交叉對戰依組別固定（A–D、B–C），沒有跨組的種子比較
- `rule: "v1"` 是 2026 的規則（勝場 → 總得分 → 局數比 → 得失分比 → 隊伍 id，分母為 0 時等於分子），只給格式版本 1 的備份用。`Archive.rank` 依備份版本決定
- **主辦決定的順序**存在 `tournaments.tie_orders`（jsonb，`[[隊伍 id…], …]`，每組由好到壞），用**隊伍集合**對應同分：比分被修改、同分的隊伍變了，舊的順序就自動不再套用。寫入走 RPC `set_tie_order()`（鎖 tournament 列，取代同一集合的舊順序；已撤銷 anon 的執行權限）。開始新一屆清空賽程時一併清空
- 後台：`/admin/scheduler` 上方「預賽同分」卡片（[TieDecisions.tsx](app/admin/scheduler/_components/TieDecisions.tsx)）：未決定的琥珀色在上，主辦在畫面上排好再按儲存；已決定的也列出，可以改。後台首頁有未決定的同分時顯示提醒。`POST /api/admin/tie-order`（`requireUnlockedAdmin()`，不需要 PIN）：送來的隊伍必須是目前的同分（`tiesToDecide()`），否則 409；請求也帶畫面上看到的狀態（`expected`：是否已決定、原本的順序），和目前的不同就回 409「這個同分剛被其他主辦改過」，卡片隨即重新整理。所以另一支停在「未決定」的手機不會蓋掉剛存的順序（否則戰績表會顯示後存的順序，淘汰賽裡卻是依先存的順序填入的隊伍）。剩下的時間差：route 讀完到 `set_tie_order()` 寫入之間的幾毫秒內兩筆同時送出，仍可能都通過；要完全避免得把比對放進 RPC（換簽名、要兩次 migration），兩位主辦同時按同一張卡片的機率太低，決定不做。儲存後跑 autoFill
- **何時算同分**：該組的比賽全部 finished 或 canceled 之後才標示（預賽進行中還沒打的隊伍「全部相同」不算）；跨組的同分在整個預賽結束後
- **組內同分還沒決定時，「依預賽成績」的區段先不列出**（`placementBands()` 的 `waitingForTie`）：未決定的同分在組內暫時用隊伍 id 排序，只是佔位；拿它去跨組比較，公開頁會把一支之後可能是小組第 1 的隊伍寫成「第 5 名」。所以只要某組在這個區段的名次上有未決定的同分，`rows` 就是 null，公開頁顯示「預賽有同分，等主辦決定名次後公布」，`tiesToDecide()` 也不列出這個區段的跨組同分（組內決定後才列）
- **autoFill**：`groupStandings()` 在未決定的同分名次回傳 null，那些淘汰賽位置先不填；其他位置照常。改已決定的順序不會更動已填入的隊伍（autoFill 只填空位）
- 公開戰績表：欄位 勝 / 負 / 局（4:2）/ 分（126:112），排序仍依比值；同分的隊伍標「同分，待主辦決定」或「主辦決定」。「依預賽成績」的區段同樣標示

**D25. 盃賽的主題色和 logo。** 換盃賽時讓使用者一眼看出 App 目前在服務哪個盃賽（D2）
- 設定頁可以選主題色、上傳 logo。開始新一屆時預設清空（2026-12 修改，原本預設保留；下一屆通常是另一個盃賽，見 D17）
- **主題色從預設色盤選**（6–8 色，其中一個是目前的橘色並當作預設值），每一色都確認在深色背景上的文字對比足夠。不開放自由選色
- **logo 在設定頁上傳，存在資料庫**，限 200KB 以內，接受 PNG、JPG、WebP。不接受 SVG（可以夾帶 script）。存在資料庫是為了讓 logo 跟著備份匯出，歷屆紀錄頁也能顯示當年的 logo 和主題色，而且不用另外設定檔案儲存空間
- **套用範圍**：App 內的標題列（logo 和盃賽名稱）、按鈕和強調色、瀏覽器的 `theme-color`、分享預覽圖（LINE、iMessage、Facebook）。**主畫面圖示（PWA manifest 的 icons）和 App 名稱固定是 VolleyPal**，因為手機系統會快取已安裝的圖示，換了也不會更新

**D25 已實作**：
- **色盤**在 [lib/theme.ts](lib/theme.ts)：橘（預設，目前的顏色）、綠、青綠、天藍、藍、靛藍、紫、粉紅，共 8 色（2026-12 主辦選定）。刻意不放琥珀 / 黃（警告、金級）和紅（刪除、錯誤）。每色有 4 個色階（按鈕、漸層起點、漸層終點、小字強調），`tests/theme.test.ts` 檢查每個色階在背景和卡片上的對比都 ≥ 4.5:1，按鈕上的深色字也是
- **主題色**存在 `tournaments.theme_color`（色盤的 key，資料庫 CHECK 只接受這 8 個）。根 layout 把 `themeStyle()` 的 CSS 變數（`--primary`、`--ring`、`--brand-strong`、`--brand-to`、`--brand-soft`）寫在 `<html>` 的 inline style，`generateViewport()` 把 `theme-color` 換成主題色。主題色相關的 class 一律用這些變數（`bg-primary`、`text-brand-soft`、`from-brand-strong to-brand-to`…），**不要再寫死 `orange-*`**。銅級標示的橘色不是主題色，維持不變；`global-error.tsx` 讀不到資料庫，維持橘色
- **logo 另外存一張表 `tournament_logos`**（2026-12 決定，不放在 tournaments）：tournaments 在頁面和 API 裡大多用 `select *` 讀，270KB 的欄位放在那裡會讓資料庫流量爆掉。內容存 base64，跟著備份匯出、匯入。RLS 開啟、沒有 policy
- **顯示**：頁面用 `/api/logo?v=<updated_at 毫秒>`（`getLogoSrc()` 只讀 `updated_at`）。同網域，CSP 的 `img-src 'self'` 本來就允許，`proxy.ts` 沒有改。`v` 是目前版本時才讀圖片，瀏覽器和 Vercel CDN 都快取一年（`s-maxage`；換 logo 就換網址）；其他 `v`（舊網址、沒帶、亂填）只讀 `updated_at`，回 307 轉到目前版本的網址，轉址本身不快取，所以用亂填的 `v` 不能讓每次請求都從資料庫讀整張圖；回應帶 `nosniff` 和 `sandbox` CSP。沒上傳 logo 時用 VolleyPal 的 `/logo.png`
- **上傳**：`POST /api/admin/logo`（multipart 的 `file`）/ `DELETE` 移除，`requireUnlockedAdmin()`，不需要 PIN（重新上傳就能復原）。檔案類型**看檔案開頭的位元組**（[lib/logo.ts](lib/logo.ts) 的 `sniffImage()`），不看檔名和瀏覽器送的類型，所以改名成 .png 的 SVG 會被擋。超過 200KB 回 413
- **標題列**（[AppHeader.tsx](components/nav/AppHeader.tsx)，2026-12 決定）：首頁是 logo + 盃賽名稱；其他頁面是 logo + 兩行（上面小字盃賽名稱、下面原本的頁面標題或返回連結），返回頁面整塊都是返回連結。首頁 Hero 有盃賽 logo 就用它，名稱的漸層跟著主題色
- **分享預覽圖**（Open Graph，2026-12）：`GET /api/og`（[route.tsx](app/api/og/route.tsx)）用 `ImageResponse` 畫 1200×630 的 PNG，主題色漸層（`primary` → `to`）中間放 logo。metadata 在根 layout 的 `generateMetadata()`：`og:title` 是盃賽名稱（沒有 tournament 時是 VolleyPal），`<title>` 仍是 VolleyPal。頁面可以設自己的 `title`；如果設了自己的 `openGraph`，會整個取代 layout 的，圖也要自己帶
  - **圖上不放文字**：`ImageResponse` 內建的字型沒有中文字，會變成方框；CJK 字型要好幾 MB。盃賽名稱放在 `og:title`
  - **快取**：網址是 `/api/og?v=<主題色>-<logo 的 updated_at 毫秒>-<設計版本>`（[lib/ogImage.ts](lib/ogImage.ts)），換主題色或 logo 就換網址，新的分享會拿到新圖。做法同 `/api/logo`：只有完全相同的目前網址才讀 logo 和畫圖，並快取一年；其他查詢字串（舊的、亂填的、多帶參數的）回 307 轉到目前網址，轉址不快取。**改圖的設計時要把 `DESIGN` 加 1**。不用 `opengraph-image.tsx` 檔案慣例，因為它的網址只跟著程式碼變，換 logo 時不會變。各 App 自己也會快取預覽，已經分享過的連結不一定會更新
  - **退回預設**：`ImageResponse` 不支援 WebP（會拋錯），盃賽 logo 是 WebP 時改用 VolleyPal 的 logo。讀不到資料庫時用橘色 + VolleyPal 的 logo，只快取 60 秒
  - **絕對網址**：`metadataBase` 用 Vercel 的系統變數 `VERCEL_PROJECT_PRODUCTION_URL`（Vercel 專案要開啟「Automatically expose System Environment Variables」），沒有時是 `http://localhost:<PORT>`
  - 路徑在 `/api` 底下，`proxy.ts` 不經過它，不會被轉址，也不加 CSP。不讀 cookie，圖和 metadata 都沒有個資
- **設定頁**：「主題色和 logo」卡片（[BrandingForm.tsx](app/admin/settings/_components/BrandingForm.tsx)），點色塊立即儲存；logo 可上傳、更換、移除（移除要按兩次確認）
- **開始新一屆**：預設改回橘色並刪除 logo（下一屆通常是另一個盃賽，見 D17）；同一個盃賽的下一屆可以取消勾選「主題色和 logo」保留（`start_new_season()` 的 `p_reset_branding`）
- **備份**：`tournament_logos` 加進備份，`format_version` **沒有加 1**：當時 v2 還沒上線，沒有真的格式 2 備份。比這更早的格式 2 備份（例如 `backup-v2-team.json`）沒有這兩項，匯入時主題色用橘色、沒有 logo；歷屆紀錄頁也一樣
- **歷屆紀錄頁**：`Archive.theme` / `Archive.logo`。去個資時保留 `tournament_logos`；logo 用 data: URL 顯示（CSP 已允許），`logoDataUrl()` 再檢查一次檔案內容，不合格就不顯示 logo。主題色的 CSS 變數只套在檢視區塊上，所以後台用今年的顏色，檢視區塊用當年的顏色

## 新基準需要的 schema 變更

新 `0001` 要包含的內容：

- `tournaments`：
  - 新增 `registration_mode`、`num_groups`、`min_team_size`、`max_team_size`、`foreign_quota_scope`、`tier_options`、對帳用的回應 Sheet ID（報名表、waiver 各一）、開打時間 `day_starts_at`（D11 的預估結束時間）
  - 外籍上限沿用 `max_non_taiwanese`，或改名為較中性的名稱（實作時決定）
  - 移除 `skip_third_place`、`skip_silver_bracket`、`skip_silver_third_place`（D19）
  - 主題色 `theme_color`（D25，logo 另外放在 `tournament_logos` 表）；D24 主辦決定的同分順序 `tie_orders`（都已加入）
- `grouping_strategy` enum 加入 `balanced`，以及 D23 的生肖三合、血型各兩個值
- `matches`：
  - `group_label` 改為文字（A–D）
  - 以 `stage` / `tier` / `round` / `slot` 取代 `phase`
  - 以 `team_a_from` / `team_b_from` / `referee_from` 取代 `team_a_source` / `team_b_source`（D20）
- 新增 `form_submissions`（D21）
- 新增 `tournament_logos`（D25，已加入）
- 新增 `waivers`（含 `submission_id`、配對方式、封存狀態）；移除 `pending_waivers` 和 `registrations.waiver_signed_at`（D10）
- `registrations`：新增 `submission_id` 和 `blood_type`（D23），移除 `raw_form_payload`。生日、MBTI 在 v1 已可為 null，不需要改；「選填」只牽涉報名表和分隊策略的檢查
- `admins` 新增 `disabled_at`（D18）
- 新增 `schema_migrations`（D3）
- 整併 0002–0006：RLS（新表的政策要一併補上）、rate limit、`bump_match_score`、`import_backups`、匯入 RPC（D22，配合新 schema 改寫）

## 建議實作順序

1. **寫新基準**：依上面的清單寫出新 `0001`、`schema_migrations` 和 migration 腳本，在 Docker 驗證
2. **小而獨立的項目**：`form_submissions` 與 webhook 改為先存後處理（D21）、`waivers` 表（D10）、admin 管理（D18）、開始新一屆（D17）
3. **賽制**（工程量最大）：`tournamentFormat` 一般化（D11、D12、D19）→ 比賽位置與來源結構化（D20）→ scheduler → autoFill → Bracket UI → 淘汰賽裁判預排（D13）→ 預估結束時間。先寫測試，把「宣稱的場數」和「scheduler 實際產生的結果」逐一比對（沿用 `tournamentFormat.test.ts` 的做法）
4. **分隊**：`balanced`（D14）、`*_together` 比例分配（D15）、外籍名額 `team` 範圍的硬限制（D8）
5. **隊伍模式**（D6、D7）：隊伍報名表的 Apps Script、webhook、隊伍審核 UI
6. **對帳與手動補件**（D9）
7. **歷屆備份檢視頁**（D5）+ `format_version` + 去識別化的 fixtures
8. **排名與外觀**：預賽同分處理（D24）、主題色和 logo（D25）
9. **上線**（2026-12-22 完成到 merge，見〈正式環境〉）：下載南加最新備份，用歷屆紀錄頁確認完整 → 刪除南加 v1 的 Supabase 專案，建立共用專案並套用 `0001`（D2、D4）→ Vercel 換 Supabase 環境變數 → merge `v2` 到 `main` → 設定北加盃賽（名稱、隊伍模式、主題色、logo）→ 建立 service account、接上北加的表單

---

## 用語慣例

- 下層名次戰在 v1 的程式和資料庫叫 `silver_*`，但給球員看的文字**不用「銀盃」**。v1 的寫法是「爭冠組（1-4 名）」「5-8 名排位賽」「5-6 名」「7-8 名」；v2 改用「金級（1-4 名）」「銀級（5-8 名）」「銅級（9-12 名）」；金級以下的單場用名次（「銀級 5-6 名」）。
- 公開頁面的比賽名稱用 `matchLabel()`（中文，[lib/matchLabels.ts](lib/matchLabels.ts)）。後台計分畫面刻意顯示原始英文位置（v1 是 phase，v2 是 `rawMatchLabel()` 的「silver semifinal 1」），這是主辦的決定，不要改。
- 小組叫「A 組 / B 組」，小組賽叫「預賽」。

---

## 寫程式的慣例

- 後台 API route：先守門（`requireUnlockedAdmin()` 等）→ Zod 驗證 body → `supabaseAdmin()` 寫入 → 回傳 JSON。整個 handler 包 try/catch，錯誤一律回 JSON（Supabase 的 `PostgrestError` 不是 `Error` instance，要自己取 `message`）。
- Client 元件寫入後用 `router.refresh()` 重新抓 server component 的資料；需要立即反映的狀態，用 client 端覆蓋層處理。
- Server component 用 `key` 讓 client 子元件在資料結構變動時重新掛載（例如 `TeamsBoard` 的 key 包含隊伍 id 和成員數）。
- 時間一律用 `date-fns-tz` 以 `NEXT_PUBLIC_APP_TZ` 顯示。
- 註解寫「為什麼」，尤其是踩過的坑。修改前先讀既有註解，裡面記錄了很多決策背景。
- **不要寫死盃賽專屬的內容或隊伍數**。賽制、分組、分級都從設定推導。
- 測試只涵蓋純邏輯（scheduler、balancer、ranking、tournamentFormat、webhook 解析等）。改賽制邏輯一定要跑 `tournamentFormat.test.ts`。RPC 不在 CI 測，改 SQL 要用 Docker 驗證。

---

## Git 與工作方式

- 只有使用者明確同意時才 commit / push。「先看本地」「我測試一下」表示還不要。
- 一次 commit 一個主題，commit message 寫清楚動機與取捨。
- 跟正式資料有關的疑問（某人為什麼不見、某筆資料怎麼來的），先用唯讀查詢和備份檔比對找出原因，再提出修正 SQL 交給使用者執行。
- v2 的設計決策若在實作中需要調整，先和使用者確認，再更新本文件對應的 D 編號段落。
