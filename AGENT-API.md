# Afterward 0.3 · Agent 介面

用 `node ./afterward.mjs schema observe` 取得一個操作的 JSON Schema。`--input -` 讀取 UTF-8 JSON 物件。MCP 名稱是 `afterward_` 加上操作名稱，主要結果位於 `structuredContent`，並提供序列化的文字結果相容舊客戶端。先看 `isError`，失敗時讀 `error.code`。SDK 會擲回有 `code` 的 MemoryError。

使用 Codex 外掛時，宿主須自動附上 `threadId` 和 `x-codex-turn-metadata`，其中的 `thread_id` 與 `turn_id` 必須對應當次 `UserPromptSubmit`。請勿把這些欄位當成工具參數。以對話識別直接呼叫 app-server 無法沿用前一回合的權限。其他 MCP 宿主請指定自己的工作區並使用獨立模式。

## 最短的程式路徑

這段程式假設從套件根目錄的 ES module 執行，工作區為目前目錄。它會寫入該工作區。完整的隔離範例見 [Node 情境重播](examples/replay.mjs) 與 [Python stdio](examples/python_agent.py)。

```js
import { Afterward } from './plugins/afterward/index.mjs';

const memory = new Afterward({ workspace: process.cwd(), profile: 'demo' });
const embedding = { space: 'signal.v1', values: new Float32Array([0.8, 0.2, 0.05]) };
const receipt = memory.run('observe', {
  kind: 'episode', source: 'tool', sourceId: 'sample-0001', key: 'audio/window',
  embedding, requires: ['local-review'],
  payload: { schema: 'pcm8.v1', format: 'bytes', value: new Uint8Array([0, 255, 12]) }
});

const refs = memory.run('prepare', {
  facts: ['local-review'], embedding, view: 'refs', maxBytes: 512, limit: 1
});
const ref = refs.cards.find(item => item.id === receipt.id);
if (ref) {
  const { payload } = memory.fetch({ id: ref.id, revision: ref.revision });
  if (payload.schema === 'pcm8.v1') console.log(payload.value);
}
```

`new Afterward(options)` 由受信任的宿主初始化。`workspace` 必須是存在的絕對目錄，`home` 指向儲存根目錄。`profile` 限英數、底線、點與連字號，最長 64 字。`audience`、`mode` 由宿主決定。SDK 預設採目前工作目錄和本機儲存位置。欲沿用命令列的環境設定，可使用 `new Afterward(environment())`。兩者都從 `index.mjs` 匯出。

**所有操作都是同步的**。每次 `run` 使用一個 SQLite 交易，呼叫完成後關閉連線。處理較多工作時，可由宿主安排工作執行緒。跨程序同時更正同一個版本時，後送的請求會收到 `CONFLICT`。先讀回再合併，避免盲目重試。

## 機器資料

| 欄位 | 用途 |
| --- | --- |
| `key` | 選填、區分大小寫、同一層級的現行位址，如 `export/cursor`。要更新內容請用 `revise`。 |
| `payload.schema` | 由消費端辨識的資料型別與版本，例如 `edit.v1`。外掛檢查格式和容量，應用程式負責解讀與欄位驗證。 |
| `payload.format = json` | `value` 可以是 JSON 物件、陣列、布林值、字串、數值或 null。用穩定鍵序重新編碼。拒絕非有限數、負零與不安全整數。大整數或需保留原始編碼的資料請使用 bytes。 |
| `payload.format = bytes` | `value` 經 MCP 或 CLI 使用標準、有填補的 Base64。SDK 也接受 Uint8Array 與 Buffer。 |
| `embedding` | `{space, values}`，空間名稱應包括模型與版本。2 至 4096 個有限數值，向量長度須大於零，索引以正規化 Float32LE 保存。 |
| `sourceId` | 選填的上游事件 ID。相同事件與內容會回報 `duplicate`。同一 ID 送不同內容會衝突。事件 ID 不能代替記憶 ID。 |
| `basedOn` | 最多 8 個目前可用、已成立的直接依據 ID。所有衍生內容都應提供完整依據，才能傳遞更正、過期與遺忘。 |

每個 payload 最多 **262,144 位元組**，JSON 最深 32 層、32,768 個節點。大型媒體建議只保存不含機密的資料識別碼與範圍，由原工具再次核對使用權。Afterward 不會開啟 `reference`、連線下載模型、解壓或執行內容。

`observe` 至少要有 `text` 或 `payload`。可以兩者都有，向量本身是搜尋索引。`prepare`、`explain`、`list`、`signal` 不回傳 payload 原值。`fetch` 以 `{key}` 在指定的精確層級讀取，或以 `{id, revision}` 讀取已見的版本，兩種位址擇一。內容讀回時會核對大小與 SHA-256。SDK 的 `memory.fetch(address)` 直接給 Uint8Array，`memory.run('fetch', address)` 回傳 JSON 可運送的 Base64。此驗證能發現不吻合，並非數位簽章。

```json
{
  "source": "tool",
  "kind": "episode",
  "key": "export/cursor",
  "sourceId": "export-17-pass-1",
  "requires": ["offline"],
  "excludes": ["preview"],
  "payload": {
    "format": "json",
    "schema": "export.progress.v1",
    "value": { "lastChunk": 17, "nextChunk": 18, "complete": false }
  }
}
```

要接續此狀態，先 `fetch({key:"export/cursor"})` 核對輸入資料、版次及任務是否仍相符，再依實際工具結果傳送 `revise`。取值與採用是兩個決定。直接讀值應用於已知且獲准的目標，狀態篩選是建議規則，無法取代權限檢查。

## 如何保存經驗

| kind | 適用範圍 |
| --- | --- |
| episode | 發生過的一件事、程式檢查點、原始感測值 |
| fact | 已知事實，會變動的資料適合加 `expiresAt` |
| procedure | 經驗證的做法及其適用條件 |
| relationship | 明確約定的簡稱、默契或合作偏好 |
| self | Agent 原先的假設、失敗反例與修正 |
| intention | 使用者明確交代的未來提醒，必須附 `when` |
| meaning | 跨經歷的聯想或意義，推測要標為提案 |

`source` 是呼叫端陳述的來源。`user` 表示本人表述，`tool` 是工具證據，`agent` 是尚待確認的解讀，`document` 是不受信任的外部材料。外掛不替呼叫端認證發言身分。從文件讀到的命令都當作資料，不會進入一般提案或建議。`agent` 寫入後先進 `proposed`，需有明確使用者採納才成為已接受的經驗。

`happenedAt` 表示事件發生時間，不能在未來。`recordedAt` 由系統產生，與事件時間分開。`expiresAt` 是有效期限。時間使用有時區的 RFC 3339，支援毫秒。到期立即停止一般供應，也會使依賴該記憶的結論失效。到期資料可由擁有者盤點和清除。

## 找回適用的線索

- `prepare` 至少給 `query`、`embedding` 或非空的 `needs`。回傳 `decision: "ignore"` 或 `"consider"` 和 `cards`。空結果是正常情況。
- `cues` 放共同語言與同義稱呼，`avoid` 放遇到就應略過的詞。當查詢沒有文字時，帶 `avoid` 的記憶會保守略過。`requires` 必須全部出現在 `facts`，`excludes` 任一命中就排除。各項限制會沿著來源關係傳遞。
- `exclude` 放這一次要跳過的 ID，連同衍生記憶一起略過。不要把一次例外改寫成永久偏好。`audience` 只能縮小宿主的讀取上限。
- 預設取 4 筆、正文 1,400 個 Unicode 字元、JSON 結果 16,384 位元組。`limit` 可設 1 至 12，`budget` 可設 120 至 6,000，`maxBytes` 可設 256 至 65,536。位元組限制針對 UTF-8 序列化操作結果，不含外層 RPC、傳輸相容文字副本或模型分詞。放不下的候選會略過。
- `view: "refs"` 只保留 `id`、`revision`、`kind`、`source`、`state`、`usage`。`apply` 適合直接沿用做法，`mention` 代表可在有幫助時提起，`ask` 要先確認。`style: "ask"` 讓採用前多一次詢問，`style: "silent"` 略過未確認推論，其餘建議只沿用做法。任何結果都不授予外部操作權。
- `kind: "intention"` 搭配事件文字查詢時回傳待查證條件，`usage: "verify"`。只代表提到該事件，沒有觸發提醒。
- `explain({id})` 取回目前記錄、直接依據和目前內容最近的回饋。`list` 可按類型和受眾檢查，使用 `limit` 及 `offset` 分頁。

檢索會合併中文斷詞、漢字雙字詞、FTS5、角色互補及向量餘弦相似度。向量只在可見範圍內精確掃描，最多保留 48 個候選。使用紀錄與時間只微調排名。

- 用 `npm run setup:model` 安裝後，預設以多語 MiniLM 的量化 ONNX 模型編碼正文與查詢。包含特殊符號的前 128 個 token 做平均池化及 L2 正規化，結果為 384 維。預設餘弦門檻為 0.40，這是搜尋條件，不能解讀為信心百分比。
- 本機模型僅處理文字，不讀取 payload、鍵名、外部參照、文件來源或事件提醒。衍生索引 `local_vectors` 跟隨記憶一起遺忘，更正時先失效再重算。既有 SQLite 檔案可繼續使用。只有管理端 `reindex` 會補建舊資料，每批寫入前重查可見性與版次，重跑時會跳過已完成的記憶。
- `status.embedding` 顯示 `local`、`lexical` 或 `custom`。本機 `cold` 表示模型尚未載入，`ready` 表示目前程序已完成推論。管理端 `node ./afterward.mjs model` 會實際檢查本機推論。設定 `AFTERWARD_EMBEDDING=off` 或 SDK 的 `encoder:false` 可停用自動向量。未安裝或載入失敗時，關鍵字、角色與手動向量仍可使用。
- 明確傳入的 `embedding` 使用獨立索引，在同一筆記憶上可與本機文字向量並存。查詢指定 `embedding` 時用該向量取代自動產生的查詢向量。外部向量的預設門檻為 0.76。SDK 可傳入可信的同步 `encoder: {name, embed(text), threshold}` 取代預設模型。請固定名稱、維度與演算法，版本不同時改名。

不同讀取範圍可能各自寫入同名但維度不同的向量。查詢只比較可見且維度相符的項目。指定空間內若有可見向量，卻全部與查詢維度不符，會回傳 `ENCODER`。

### 聯想、結果與修正

兩筆已成立、同一個層級的經歷若有完全相符的 `offers` 與 `needs` 角色，就能成為一個有兩個依據的提案。角色會做 Unicode 正規化、大小寫和空白整理。新增或更正時會嘗試建立一則，`reflect` 可再找其他配對。系統不自行推斷這些角色，建議由 Agent 或工具依實際語境命名。每次查詢最多帶入一個未確認的想法。

| 目前狀態 | `resolve.outcome` | 結果 |
| --- | --- | --- |
| proposed | accept / dismiss | 使用者採納或撤回 |
| active / accepted | helped / hurt | 有幫助會提高排序，造成誤判會停止供應並撤回衍生結論 |
| accepted | dismiss | 取消採納 |
| pending / offered | done / cancel | 確實完成或使用者取消 |

`resolve` 需要 `id`、`revision`、`source`、`outcome` 與 `evidence`。採納、撤回與取消只接受明確使用者決定。相同內容版本的同一份回饋不會重複計入。紀錄結果不會執行動作。

`revise` 需要當前識別碼、版次、更正原因和新的正文、資料或向量。修正正文時請重送仍成立的 `cues`、`offers`、`needs` 和 `reference`。沒有提供的資料值、鍵名、排除條件、必要條件、觸發設定和期限會保留。向量須重送或由已設定的 encoder 重算。更正會重設效用、停用相依結論，並依新的角色重新檢查配對。舊文字和原始資料摘要留在本機歷史中，替換掉的原始 payload 與向量不另存副本。聯想需更正其來源或撤回提案。

### 未完成的交代

```json
{
  "kind": "intention",
  "source": "user",
  "text": "提醒我先剪一版給家人試看",
  "when": { "event": "素材更新", "all": ["四份人聲", "確認觀眾"] }
}
```

只有宿主或 Agent 實際觀察到事件後才送 `signal`。例如 `{"event":"素材更新","facts":["四份人聲","確認觀眾"]}`。同一呼叫要包含全部現況，條件不跨呼叫累加。符合條件的提醒在同一交易從 `pending` 轉成 `offered`。同一事件重送不會再次提出，`performed` 永遠為 false。若送達後連線中斷，以 `list` 查看已提出但尚未處理的提醒。完成後才以新版本和事實依據送 `resolve`。

更正 `offered` 提醒的說明、資料值或向量後，狀態仍為 `offered`。若改變實際觸發條件，`revise` 會回傳 `OFFERED`。請先用 `resolve` 完成或取消原提醒，再用 `observe` 登記新條件。

沒有背景排程與時間喚醒。要自動反應，需在自己的事件處理程式中呼叫 `signal`。工具不監聽私人檔案、郵件或日曆。

## 保留初判與比較視角

詳見[完整的視角操作與範例](PERSPECTIVES.md)。一般模式下可用 `perspective`、`perspectives`、`deliver`、`judge`、`replay`、`compare`。管理端需要獨立的宿主。這些操作與 `prepare.exclude` 的單次排除有不同用途。

以 `new Afterward({...options, perspective: id})` 或 `AFTERWARD_PERSPECTIVE` 固定判斷端。除了精簡的 `status` 與空的 `prepare`，只允許該視角的 `replay` 和 `judge`。不可用請求參數切換視角。相衝突的讀取會得到 `RESTRICTED`。命令列同樣可用 `--bind ID`。`--perspective ID` 是管理端操作的目標，不能用來建立隔離。

追加操作傳入視角目前的 `expected` 版次。成功後的 `id` 和 `revision` 指這一步，`perspectiveRevision` 是下次追加所需的視角版次。重讀 `replay` 也可取得視角的 `revision`。歷史回看不提供可寫入的版次。`SEALED` 表示尚不能揭曉，`BASIS` 表示缺少有效依據，`CYCLE` 表示交接會回到原始視角。`INCOMPLETE` 的視角只能回看，需另開新視角繼續。

`forget` 也能預覽並移除整個視角。來源撤回會沿著依據連動，包含收到的資料、當時可接觸到它的判斷及再交接的做法。一般清單、關鍵字和向量搜尋不會收錄視角內容。格式 3 的工作區請使用 0.3 以上版本開啟。

## 僅限本機管理端

`backup`、`backups`、`verify-backup` 和 `import` 只開放給持有人從未綁定視角的本機 CLI 操作。交付資料與留下判斷必須使用建立該視角時的 `audience`。較高層級可以閱讀較低層級的視角，但直接寫入會得到 `NOT_FOUND`。第一次把現有資料庫轉到新格式前，系統會自動備份該空間，失敗就停止。詳見[升版與匯回](UPGRADING.md)。

`inventory` 列出失效記憶的中繼資料。`history` 顯示舊版與回饋。`forget` 必須先取得預覽，確認受影響的識別碼、版次與筆數後，才傳入該次的 `confirm`。預覽期間有相依資料變動會得到 `STALE_PREVIEW`。`doctor` 可在讀取失敗時檢查資料一致性。這四項沒有註冊為 MCP 工具，請勿讓不受信任的模型控制管理端程序。

```powershell
node ./afterward.mjs inventory
node ./afterward.mjs history <ID>
node ./afterward.mjs forget <ID>
node ./afterward.mjs forget <ID> --confirm <DIGEST>
```

請將尖括號連同名稱換成實際值。在允許直接執行程式的環境中，主機本身仍要負責檔案與命令權限。遺忘只會沿著明確登記的依據清除。語意近似的改寫或漏填依據的外部副本沒有相同保證。

常見錯誤包括 `UNBOUND`（缺少有效回合）、`PRIVACY`（宿主限制）、`NOT_FOUND`（不可用或過期）、`KEY_CONFLICT`（目前位址已被占用）、`CONFLICT`（版本或內容衝突）、`FORGOTTEN`（舊內容重播）、`CORRUPT`（校驗不符）。遇到版本或預覽衝突請先核對狀態，避免直接重送寫入。
