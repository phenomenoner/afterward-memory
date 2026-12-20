# 讓記憶晚一點進來 · Perspectives

[English](#using-perspectives) · [先聽三秒](https://phenomenoner.github.io/afterward-memory/#first-look) · [操作契約](AGENT-API.md)

兩個人都想留下電話末尾的三秒。一位聽過家人的說法，另一位只想先確認原始檔。決定一樣，依據很不同。Afterward 讓他們先保有各自的第一次，再決定要交換哪些線索。

## 在本機親自試一次

在解壓縮的資料夾執行 `node ./afterward.mjs studio --demo`，開啟終端機顯示的本機網址，選「視角與初判」。這是獨立示範，請使用虛構資料。

1. 選小禾。她原本要剪掉三秒，收到女兒的說明後改變了做法。把回看時間調到兩筆紀錄之間，看看當時有什麼理由。
2. 回到現在，和阿川比較。兩個人最後都留了三秒。分開看誰收到家人的話，誰只有原始錄音。再看兩人的依據哪裡重疊。
3. 建立新視角，選「也可先給方法」。在「交付資料」選「只交接方法」，選小禾的判斷。試填「剪輯錄音時」「先核對停頓怎麼來的」「若是匯出工具補的靜音就剪掉」。下一位可以接手這個問題，無須知道誰打了那通電話。

按 Ctrl+C 結束示範。若要用自己的工作區，請在**同一個工作目錄**下執行 `node <程式所在路徑>/afterward.mjs studio`，使用與 Agent 相同的資料目錄、設定檔和存取層級。網址含本次的本機存取金鑰，請勿轉傳。

**相容性**　請先更新共用該工作區的程式。現有資料庫第一次建立視角時，Afterward 會先驗證舊格式的自動備份，才升至格式 3。0.1 和 0.2 無法開啟升級後的檔案。要退回舊版，請將原格式備份[匯回另一個資料目錄](UPGRADING.md)，並保留後來的進度。示範使用獨立資料。

**存取層級**　交付與判斷都要用建立視角時的 `audience`。例如「專案」可以回看「公開」的視角，若要留下初判，需在公開層級開啟。上游證據被遺忘後，如果無法確認某個時間點的歷程完整，仍可看到未受影響的初判，比較結果會標示 `incomplete`。

## 在 Codex 分開兩邊的視野

**管理端**選一個不透露答案的主題，替每位夥伴建立視角，選好初判前可給的內容。預設只給當前素材。需要交接時，另選可先給方法或可讀舊資料。開放某一類不會自動送出任何一筆。每次由管理端決定實際交付的內容與版本。

**判斷端**在同一工作區另開一個乾淨對話。把「新對話開場指令」放在第一則訊息開頭，後面寫下任務。請換成自己產生的識別碼。

```text
[[afterward:view=<視角 ID>]] 請先用 Afterward 回看這次交付的素材。
我想聽你的第一個剪法。請記下選擇、可核對的依據和還要查的事。
```

檢查 `afterward_status` 顯示 `restricted: true` 和正確的 `perspective`。這個對話會沿用同一個視角，回管理端請使用另一個對話。初判之後，再由管理端交付新的證據。在判斷端請它重新回看、記下「維持」或「改判」的理由。對不同結局要分開測試，避免把互斥說法混成一件事。

這只能限制 Afterward 交給該對話的資料。交付紀錄是宿主或管理者的陳述。系統無法證明模型讀完、相信或採用了內容，也無法收回已送出的文字。其他記憶服務、檔案、終端機及聊天紀錄，都要由宿主另行隔離。**識別碼只選擇視角，不能驗證身分。** 不要把管理端交給受限的夥伴。若無法確定此前是否接觸答案，就選「先前接觸情況不明」。事後重做請明確標為回放。

## 六個操作串起一次決定

每個操作都有同名的 CLI 命令、`run` 方法參數和加上 `afterward_` 前綴的 MCP 工具。用 `node ./afterward.mjs schema deliver` 查看完整欄位。結構化輸入可走 `--input -`。

| 操作 | 能確認的事 |
| --- | --- |
| `perspective` | 指定 `subject`、`participant`、`opening`、`exposure`。建立時沒有舊內容。 |
| `perspectives` | 管理端按權限列出可用視角。每次最多 50 筆，可用 `offset` 翻頁。 |
| `deliver` | 交付 `material`、`history` 或 `method`，保留版本、時間與取得方式。`participated`、`handoff`、`tool`、`inference` 分別代表參與、交接、工具觀察、推測。 |
| `judge` | `first` 只能寫一次。`later` 需要引用上一個判斷以後的新交付。`correction` 可更正自己的說法。`interpretation` 是後來的解釋，與原始事實分列。 |
| `replay` | `asOf` 以帶時區的時間回看當時已交付且目前仍可見的資料。發生、收錄、版本和交付時間各自有欄位。`initial: unrecorded` 表示沒有可用初判。 |
| `compare` | 同主題 2 至 8 位夥伴，列出初判、最後選擇、依據和待核對的問題。沿著引用追到不重複的根來源，保留不同答案。只交接的方法不計為新觀察。 |

### 哪些資料能交接？

- `material` 限沒有上游推論的使用者或工具事件、事實。原始文字由管理者選定，管理者仍須檢查當前素材裡是否已夾帶舊答案。`history` 交付指定的現行文字。這兩種都不會傳遞索引、提示、原始物件、向量或其他記憶。
- `method` 只給核准的適用情境、做法和例外。可以依據仍有效的記憶或另一位最新的判斷。接手的人看不到來源識別碼、誰做過、原始故事或標題。請確認三欄本身也不含敏感線索。不可藉改寫降低存取層級。
- 來源與上游的 `requires`、`excludes` 和 `avoid` 會依這次交付的 `facts` 和目標主題檢查。請只填有證據的條件。需要改變用途時，重新確認並另開合適視角。
- 交付時記下的是當時的 **版本**。正面使用回饋不改文字，原交付仍標示舊版次。更正、撤回、失效、到期或遺忘會阻止讀出受影響的內容。新判斷會停用依據上一個判斷交接的方法，原來的判斷仍留在自己的歷程。避免交接再繞回自己，若要重新開始請另開視角。
- 判斷以整份已交付材料為保護範圍。即使省略引用，也不會因少填一筆就逃過失效處理。比較只計算明確引用的依據。`incomplete` 表示已缺資料，請勿把剩餘片段當成完整歷程。請從管理端預覽遺忘範圍再確認，原檔、既有對話和外部備份要分別處理。
- 每個視角最多 64 步，重點放在一次能核對的決定。僅保留簡短理由，不收逐字思考、密碼或整段對話。禁止記錄時不會額外保存閱讀收據。

## Using perspectives

[Try the listening example](https://phenomenoner.github.io/afterward-memory/en/#first-look) or run `node ./afterward.mjs studio --demo`. Select **視角與初判** in the Chinese interface. Pick 小禾 and choose a date between the first judgment and the later account. Return to the present and compare with 阿川. Both kept the pause for different reasons. The demo uses a disposable database and synthetic evidence.

**Storage compatibility.** Update all clients sharing the database to 0.3 or newer first. Creating the first perspective verifies a snapshot of any existing older database before switching to format 3. Older clients refuse the upgraded file. Ordinary use of a format 2 workspace leaves it unchanged. To use an older client, [restore the earlier snapshot into a separate home](UPGRADING.md#upgrades-and-recovery). Keep the active copy for work done since then.

**Access tiers.** Deliver and judge at the exact `audience` that created the perspective. A project host can read a public view, but only a public host can append to it. If an erasure leaves a historical gap, surviving independent first choices remain visible and comparisons report `incomplete`.

### One decision, two contexts

The owner creates a perspective and chooses each release. The participant receives a restricted host. In Codex, start a **new** chat in the same workspace with `[[afterward:view=<ID>]]` at the very beginning of the first message, replacing `<ID>` with the returned UUID. Check `afterward_status` for `restricted: true` and the expected ID. Use a separate chat for the owner. With standalone MCP, pin the host with `--bind <ID>` or `AFTERWARD_PERSPECTIVE`. A bound server permits `replay` and `judge` for that perspective only. It returns minimal status and empty search results. No other memory operation is available.

Run this [complete example](examples/perspectives.mjs) with `node ./examples/perspectives.mjs`. It uses a temporary workspace, two restricted clients, and explicit choices made by the example. No model is involved.

```js
// owner and options refer to the same trusted workspace and profile.
const p = owner.run('perspective', {
  subject: 'Delivery', participant: 'Reviewer', opening: 'method'
})
const participant = new Afterward({ ...options, perspective: p.id })
const sent = owner.run('deliver', {
  perspective: p.id, expected: p.revision,
  id: source.id, revision: source.revision,
  share: 'method', via: 'handoff',
  method: {
    applies: 'Sharing an album',
    action: 'Test under the recipient’s actual conditions',
    except: 'A live preview needs permission checks, not an offline test'
  }
})
const seen = participant.run('replay')
participant.run('judge', {
  expected: seen.revision, stage: 'first', choice: 'Check the link',
  reason: 'The recipient is opening a live preview.', uses: [sent.id]
})
```

- Use neutral `subject` and `participant` labels. `opening` defaults to `material`. `method` also permits an approved method. `full` also permits history before a first judgment. None of these settings sends anything automatically. `exposure` defaults to `unknown`. Use `fresh` only for a host-controlled fresh start, `exposed` if the answer was available, and `reconstruction` for a later reenactment.
- Use the source `id` and `revision` and the current perspective revision as `expected`. Each append returns its own `id` and `revision` plus `perspectiveRevision` for the next append. On conflict, replay and reconcile before trying another write. There are at most 64 steps per perspective.
- A release records an owner-reported delivery, not proof of reading or adoption. Use `via` to distinguish `participated`, `tool`, `handoff` and `inference`. Current material must be an original user or tool event or fact. History supplies selected established text. Only a handoff may carry the three `method` fields. The restricted participant receives these fields without the underlying story, identifiers or labels. Verify permission and content yourself. Source conditions apply to the target subject and supplied `facts`.
- Cite receipt IDs in `uses`. `first` is immutable. A `later` judgment must cite a new receipt. Use `correction` to amend a mistake. `interpretation` records a tentative reading with evidence. A newer decision retires methods passed on from its predecessor. A handoff cannot loop back to its own source.
- `replay` accepts an optional `asOf` timestamp with a time zone. History includes surviving steps only. An absent decision is unknown. Current source corrections, expiry, permission ceilings and forgetting take precedence. An incomplete view is read-only. To continue, open a new one with an honest exposure label. All delivered material protects a decision from disclosure after revocation, including uncited inputs.
- Use `perspectives` to list accessible views and `compare` to inspect two to eight participants on the same subject. The most recent decisions cite original records through the evidence graph. Two retellings of one screenshot still trace to one origin. A method adds no observation. Different IDs cannot establish real-world independence.
- Keep the owner interface, credentials and raw files away from restricted clients. IDs choose views within an authorized scope. They do not authenticate users. Neither this extension nor a chat prefix can retract context or isolate other tools. Do not grant a restricted agent access to an unrestricted process or to the database. The host must enforce those boundaries.
