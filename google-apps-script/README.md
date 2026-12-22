# VolleyPal：Google 表單串接說明

Google 表單每收到一筆回應，就由 Apps Script 的 `onFormSubmit` trigger 把內容以 JSON 送到 VolleyPal 的 `/api/form-webhook`，並附上共用密鑰。這個資料夾裡的腳本就是負責這件事。

主辦可以用這裡的腳本**建立新表單**，也可以把腳本**接到自己原本就有的表單**上。使用自己的表單時，請先看〈[使用自己的表單](#使用自己的表單必要條件)〉，確認表單符合必要條件。

## 檔案

| 檔案 | 用途 |
|------|------|
| [createForm.gs](createForm.gs) | 建立**個人報名**表單並接上 webhook。送出 `form_type: "registration"`。**注意：題目和說明目前是 2026 南加盃賽的內容，也沒有 MBTI、血型題目，使用前要先修改檔案開頭的 `FORM_TITLE`、`FORM_DESCRIPTION` 和題目。** |
| [createCaptainTeamForm.gs](createCaptainTeamForm.gs) | 建立**隊伍報名**表單（隊長代表整隊填寫）並接上 webhook。送出 `form_type: "team_registration"`。檔案裡沒有任何盃賽專屬內容，標題和說明都從 Script Properties 讀取。 |
| [attachFormWebhook.gs](attachFormWebhook.gs) | 把 webhook 接到**已經存在的個人報名表單**（去年的表單、協辦人做的表單等）。送出 `form_type: "registration"`。 |
| [createWaiverForm.gs](createWaiverForm.gs) | 場地沒有提供 waiver 時，建立一份 waiver 表單。送出 `form_type: "waiver"`。 |
| [attachWaiverWebhook.gs](attachWaiverWebhook.gs) | 把 webhook 接到**場地提供的 waiver 表單**。這是最常見的 waiver 做法。 |

每個腳本都是獨立的：貼進一個新的 Apps Script 專案（或表單內建的腳本編輯器），設定 Script Properties，再執行安裝函式即可。

要用哪一種報名表，取決於 VolleyPal「賽事設定 → 報名方式」。表單類型和報名方式不符時，資料仍會送到伺服器，但不會寫入名單，而是留在「待處理表單」，原因是「表單類型與賽事不符」。

## Script Properties（每個腳本都需要）

在 Apps Script 編輯器左側的「專案設定」（齒輪圖示）→「指令碼屬性」新增：

```
SUPABASE_WEBHOOK_URL = https://<網站網址>/api/form-webhook
SHARED_SECRET        = <和 Vercel 環境變數 FORM_WEBHOOK_SHARED_SECRET 相同的值>
TOURNAMENT_ID        = <賽事 id，見下方說明>
```

- `SHARED_SECRET` 必須和 Vercel 的 `FORM_WEBHOOK_SHARED_SECRET` **完全相同**，否則 webhook 會拒絕。
- 報名表和 waiver 表用**同一個網址和同一個密鑰**，伺服器靠 `form_type` 分辨。
- `TOURNAMENT_ID`：v2 的伺服器**不使用**這個值，一律使用該網站唯一的賽事（每個盃賽各自一個網站，見 CLAUDE.md D1、D2）。但舊的腳本仍要求它有值，可以填 Supabase `tournaments` 表那一筆的 `id`。填錯不會影響進件，只會在伺服器記錄留下一行警告。`createCaptainTeamForm.gs` 不需要這個屬性。

漏單的補救方式見最後的〈[對帳](#對帳service-accountd9)〉。

## 新盃賽的設定流程

### 隊伍報名（報名方式 = 隊伍報名）

1. 把 `createCaptainTeamForm.gs` 貼進一個新的 Apps Script 專案。
2. 設定上面的 `SUPABASE_WEBHOOK_URL`、`SHARED_SECRET`，再加上：
   ```
   FORM_TITLE       = 表單標題（盃賽名稱和年份）
   FORM_DESCRIPTION = 選填：規則、費用、截止日，顯示在表單最上方
   MAX_PLAYERS      = 隊員欄位組數（含隊長），填 VolleyPal 設定頁的「每隊人數上限」（預設 12）
   ```
3. 執行 `createCaptainTeamForm`。執行記錄會印出表單網址、編輯網址和回應試算表網址。
4. 隊長也算一位隊員。**每位隊員都要填 email**，waiver 靠 email 配對。每筆送出會一次建立整隊和所有隊員；只要有一處不對，就整筆都不寫入。
5. 每位隊員仍要用**同一個 email** 填 waiver 表單（見下面的 waiver 段落）。

以下情況不會建立隊伍，而是列進「待處理表單」：

- **同一隊重複送出**：隊名（不分大小寫和空白）或隊長 email 和現有隊伍相同。按「以新名單取代」並輸入 PIN，會用新名單取代原本的名單：兩份名單都有的人保留報名和 waiver；新名單才有的人新增；舊名單才有的人移除，他們的 waiver 改回「未配對 waiver」，不會被刪除。
- **隊員已在別隊**：某位隊員的 email 已經在另一隊。先把他從原本的隊伍移除，再請隊長重新送出。
- **隊員缺少 email／名單內 email 重複／缺少姓名**：和隊長確認後請他重新送出。
- **隊伍人數不符**：這種情況**會**建立隊伍，只是人數超出設定的上下限。在隊伍審核畫面調整名單後，把這筆標成「已手動處理」。

### 個人報名（報名方式 = 個人報名）

**用腳本建立新表單：**
1. 修改 `createForm.gs` 開頭的標題、說明和題目（見上方表格的注意事項）。
2. 貼進新的 Apps Script 專案，設定三個 Script Properties。
3. 執行 `createVolleyPalForm`。執行記錄會印出公開網址，trigger 也會自動安裝。

**使用自己的表單：**
1. 先確認表單符合〈[使用自己的表單](#使用自己的表單必要條件)〉的條件。
2. 打開表單 →「擴充功能」→「Apps Script」。
3. 貼上 `attachFormWebhook.gs`，設定三個 Script Properties。
4. 執行 `installTrigger`，第一次執行時同意授權。
5. 執行 `testOnFormSubmit` 試送一筆，確認後台「待處理表單」或報名名單有收到（見〈[不實際填表的測試](#不實際填表的測試)〉）。

### Waiver

**場地提供的表單（最常見）：**
1. 打開場地的 Google 表單 →「擴充功能」→「Apps Script」。
2. 貼上 `attachWaiverWebhook.gs`，設定三個 Script Properties。
3. 執行 `installTrigger`，第一次執行時同意授權。
4. 確認表單**有問 email**。webhook 靠 email 把 waiver 配對到報名者。只問姓名的話，每一筆 waiver 都會進「未配對 waiver」，要主辦逐筆手動配對；可以請場地加一題 email。

**自己建立：**
1. 把 `createWaiverForm.gs` 貼進新的 Apps Script 專案，設定三個 Script Properties。
2. 修改檔案開頭的 `WAIVER_TEXT`，改成實際的 waiver 內容。
3. 執行 `createVolleyPalWaiverForm`，把公開網址和報名表網址一起發給球員。

## 使用自己的表單：必要條件

VolleyPal 依**題目標題**找答案：只要標題**包含**某個關鍵字（不分大小寫），就當成那個欄位。所以題目可以用中文或英文，也可以有補充文字，例如「國籍 (非台灣人僅接受前十位)」。

### 個人報名表

| 欄位 | 必要性 | 標題要包含（任一） | 答案格式 |
|------|------|------|------|
| 姓名 | **必要**，沒有會進「待處理表單」 | `姓名`、`name` | 請球員填和 waiver 上**相同**的名字 |
| Email | **必要**（waiver 配對、重複報名判斷都靠它） | `email`、`e-mail`、`電子郵件`、`電子信箱` | 也可以改用 Google 表單內建的「收集電子郵件地址」 |
| 國籍 | 有外籍名額時**必要** | `國籍`、`nationality`、`country` | 見下方說明 |
| 性別 | 建議 | `性別`、`gender`、`sex` | 答案含「男／女」或 male／female |
| 場上位置 | 建議 | `位置`、`position` | 答案含「舉球」「二傳」「setter」視為舉球員；含「不要」「非舉」等否定詞則不算 |
| 電話 | 選填 | `電話`、`phone` | |
| 暱稱 | 選填 | `暱稱`、`常用稱呼`、`英文名`、`nickname`、`preferred name` | |
| 生日 | 用星座或生肖分隊時**必要** | `生日`、`birthday`、`dob` | 建議用 Google 表單的「日期」題型 |
| MBTI | 用 MBTI 分隊時**必要** | `mbti`、`人格`、`性格` | 四個字母，例如 INFP |
| 血型 | 用血型分隊時**必要** | `血型`、`blood` | A／B／O／AB；「不知道」視為未填 |

缺少分隊策略需要的欄位時不會擋下報名。賽事設定頁選擇策略時，會顯示名單中缺資料的人數，那些人分隊時會當作補位。

**容易出錯的地方：**

- **國籍的選項**：答案含「非台」「外籍」「外國」「海外」「其他」「foreign」「other」等字，才會算成非台灣人。**沒填或認不出來的答案一律算台灣人。** 例如選項寫成「美國」「日本」，就會全部被算成台灣人，外籍名額會失效。建議選項直接寫「台灣」和「非台灣」。
- **題目順序**：VolleyPal 取**第一個**標題符合、而且有作答的題目。所以「姓名」題要排在任何標題也含「姓名」或「name」的題目**之前**，例如「暱稱 / Preferred Name」「緊急聯絡人姓名」。email、電話也一樣：「緊急聯絡人 email」不能排在本人 email 之前。
- **其他題目的標題**：不要讓無關的題目標題含有上表的關鍵字。曾經發生過「場上偏好位置 (Preferred Position)」被當成暱稱的情況。
- **允許編輯回應**：球員修改回應時，會再送出一次。個人報名會更新同一位報名者的資料（以 email 判斷）；隊伍報名會列為「同一隊重複送出」。

### 隊伍報名表

隊伍報名表的題目標題要照固定的格式，因為每位隊員都有「姓名」「Email」，只靠關鍵字分不出是誰的：

```
隊伍名稱（或「隊名」「Team Name」）
隊長姓名、隊長 Email、隊長電話、隊長性別、隊長國籍
隊員 2 姓名、隊員 2 Email、隊員 2 性別、隊員 2 國籍
隊員 3 姓名 …（依此類推到人數上限）
```

- 標題必須以「隊長」或「隊員 N」**開頭**，後面接「姓名／Email／電話／性別／國籍」（英文 name／email／phone／gender／nationality 也可以）。空格多寡不影響。
- 隊伍名稱、隊長姓名必填；每位有填資料的隊員都要有姓名和 email。
- 國籍的選項規則同上。
- **沒有現成的「接到既有隊伍表單」腳本。** 建議直接用 `createCaptainTeamForm.gs` 建立新表單。一定要用自己的表單的話，可以使用 `attachFormWebhook.gs`，把裡面的 `form_type: 'registration'` 改成 `form_type: 'team_registration'`，並確認題目標題符合上面的格式。

### Waiver 表

| 欄位 | 必要性 | 標題要包含（任一） |
|------|------|------|
| Email | **強烈建議**，自動配對只靠 email | `email`、`e-mail`、`電子郵件`、`電子信箱` |
| 姓名 | 建議，方便主辦手動配對 | `姓名`、`name` |

缺少 email 的 waiver 也會被記錄下來，只是會進「未配對 waiver」，要主辦手動配對。

### 回應試算表

對帳功能（見最後一段）會讀取表單的回應試算表，所以表單要**連結到一份 Google 試算表**（表單編輯畫面 →「回覆」→「連結至試算表」）。Google 自動產生的「時間戳記」欄不要刪除或改名。

## 表單資料的處理方式

- 每一筆送出都會**先原樣存進** `form_submissions`，再處理。webhook 無法自動處理的（缺姓名、可能重複、格式錯誤）會留在 `/admin/teams` 的「待處理表單」，不會遺失。同一筆 Google 回應重送（`form_response_id` 相同）會被認出並略過。
- **個人報名**：以 `(賽事, email)` 新增或更新報名者，email 一律轉成小寫。
- **隊伍報名**：在同一個交易裡建立隊伍、每位隊員的報名和隊伍成員（見上面的隊伍報名段落）。
- **Waiver**：一律新增一筆 waiver。有相同 email 的報名者就自動配對，沒有就進「未配對 waiver」讓主辦手動配對。waiver 比報名先到的話，報名進來時會自動配對。
- **確認付款**：個人模式在 `/admin/teams` →「候補」分頁按「確認」；隊伍模式在「隊伍審核」以隊伍為單位確認。確認時會檢查總人數上限和外籍名額。

## 不實際填表的測試

每個腳本都有 `testOnFormSubmit` 函式，會送出一筆模擬資料。在 Apps Script 編輯器選擇這個函式並執行，然後確認：

- 執行記錄顯示 `2XX` 回應。
- 後台的報名名單、「待處理表單」或「未配對 waiver」出現這筆資料。
- 測試完記得刪除這筆測試資料。

## Trigger 的範圍

每個腳本的 `removeExistingFormTriggers_()` 只會移除**同一份表單**的舊 trigger。所以報名表和 waiver 表可以放在不同的 Apps Script 專案（甚至同一個專案），不會互相刪掉對方的 trigger。

## 對帳：service account（D9）

trigger 可能在沒有任何提示的情況下停止運作。2026 年報名表的 trigger 停了大約六週才被發現。VolleyPal 的「對帳與補件」頁（`/admin/reconcile`，從 `/admin/teams` 進入）會讀取每份表單的回應試算表，和 webhook 實際收到的資料比對：

- **Sheet 有、系統沒收到**：trigger 沒送到的回應。按「補入」會走和 webhook 完全相同的流程（先存再處理），結果就像 trigger 當時正常運作一樣。
- **收到了但還沒處理好**：已存入但還沒套用，到「待處理表單」處理。

比對方式：用試算表的「時間戳記」欄和 Apps Script 送出的 `submitted_at`（同一筆回應在 Google 的時間）比對，相差 2 秒內算同一筆；同一秒有好幾筆時，再用 email 區分。`testOnFormSubmit` 送出的是當下時間，對不到任何一列，會被算成「系統多」，不影響結果。

讀取試算表需要一個 Google **service account**，可以把它想成 App 專用的 Google 帳號，主辦把回應試算表以「檢視者」權限分享給它。**每個盃賽各建一個**，萬一金鑰外洩，也只能讀到那個盃賽的試算表，而且可以單獨撤銷。

### 建立 service account（每個盃賽一次）

1. 到 <https://console.cloud.google.com>，上方的專案選單 →「新增專案」，例如命名為 `volleypal`。不需要設定帳單。兩個盃賽的 service account 可以放在同一個專案。
2. 「API 和服務」→「程式庫」→ 搜尋 **Google Sheets API** →「啟用」。只需要這一個 API。
3. 「IAM 與管理」→「服務帳戶」→「建立服務帳戶」，用盃賽命名，例如 `volleypal-socal`。授予角色的步驟直接略過，不需要任何角色。
4. 打開剛建立的服務帳戶 →「金鑰」→「新增金鑰」→「建立新的金鑰」→ 選 **JSON**。檔案只會下載這一次，它等同密碼。
5. 記下服務帳戶的 email（`volleypal-socal@<專案>.iam.gserviceaccount.com`）。對帳頁面上也會顯示。
6. 在終端機把金鑰轉成一行並複製：
   `base64 -i <下載的金鑰>.json | tr -d '\n' | pbcopy`
7. Vercel → 該盃賽的專案 → Settings → Environment Variables → 新增 `GOOGLE_SERVICE_ACCOUNT_KEY`，值貼上剛才複製的內容（只勾 Production），然後重新部署。完成後刪除下載的檔案，或只存在密碼管理工具裡。**絕對不要 commit，也不要放進 repo 裡的任何檔案。**

### 每一屆要做的事

1. 打開報名表的回應試算表（隊伍報名的話是隊伍報名表的）和 waiver 表的回應試算表 →「共用」→ 加入 service account 的 email，權限選**檢視者**，取消勾選「通知」。
2. VolleyPal →「賽事設定」→「規則與表單連結」→ 把兩份試算表的網址貼進「回應試算表（對帳用）」。系統會從網址取出 ID。
3. 「對帳與補件」→「開始對帳」。有問題時會直接說明原因，例如沒有分享（以及要分享給哪個 email）、ID 錯誤、Sheets API 沒有啟用、金鑰沒設定或已撤銷。

### 沒有 service account 時：手動補件

在同一頁，主辦可以從回應試算表複製一整列（點左邊的列號再複製）貼上。VolleyPal 會先顯示讀到的內容，確認後才送出，走的也是同一套流程。service account 讀得到試算表時，標題列會自動取得；讀不到時，請把試算表第一列（標題列）一起貼進標題欄。同一列不會被補入兩次。

### 更換或撤銷金鑰

Google Cloud → 該服務帳戶 →「金鑰」→ 刪除舊金鑰、建立新金鑰，再更新 Vercel 的 `GOOGLE_SERVICE_ACCOUNT_KEY`。把 service account 從試算表的「共用」名單移除，它就立刻無法讀取那份試算表。
