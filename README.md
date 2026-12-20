# 後來 · Afterward Memory

**繁體中文** · [English](README.en.md) · [互動網站](https://phenomenoner.github.io/afterward-memory/) · [下載 Release](https://github.com/phenomenoner/afterward-memory/releases/latest) · [Agent API](AGENT-API.md) · [MIT](LICENSE)

![筷子輕敲碗沿，兩聲波形接上四戶人家的窗光](assets/two-taps.png)

## 上次一起學到的事，下次動手前就想起來

**Afterward Memory 是給 Codex 與支援 Model Context Protocol（MCP）的 AI Agent 使用的本機長期記憶工具。** 它在 SQLite 裡保存有來源的經驗、約定與待辦，也接受 JSON、位元組和向量。程式可以只取需要的內容，使用者可以追查、修正與遺忘。採用 MIT 授權。

記下「將會議改到下星期五的下午。」後，換個對話用英文問 *When is our meeting?*，Agent 也能找回中文原文。[試試本機多語混合搜尋](#本機多語混合搜尋) · [在網頁比較兩種搜尋方式](https://phenomenoner.github.io/afterward-memory/#story-3)

> 三月，阿嬤敲兩下碗，叫大家回家吃飯。九月，住在四個城市的家人各錄了一聲「來了！」。現在你要剪片頭。
>
> 「如果讓那兩聲敲碗先響起來，接著才聽到四個人回家，會怎麼樣？」

兩段錄音可以靠「一聲招呼」這個共同角色連起來。點進提案，能看到兩個來源。若後來才知道那是收音時的碰撞聲，改正記憶後，這項提案也會跟著撤回。用 `node ./afterward.mjs demo` 就能重播整個過程。

### 如果已經知道結局，還能有第一次嗎？

我們把共同記憶想成海床。帶著什麼問題、在什麼時候相遇，決定了哪一部分會浮上來。同樣一段錄音，有人聽到一句告別，有人注意到告別之後的三秒。讓他們先各自聽完，再交換所知，才看得出哪一句話改變了誰的想法。

Afterward 把「事情發生了」「系統收錄了」「這位夥伴收到了」分開記。你可以把舊答案留到初判之後，只傳查證的方法和例外，再對照各自的理由。三位夥伴如果都在轉述同一張截圖，來源仍只有一份。

[親自聽那三秒](https://phenomenoner.github.io/afterward-memory/#first-look) · [保留初判與交接方法](PERSPECTIVES.md) · [雙視角程式範例](examples/perspectives.mjs)

執行 `node ./afterward.mjs studio --demo`，選「視角與初判」即可在獨立資料中體驗。在自己的工作區第一次建立視角時，該資料庫才會升級至格式 3，舊版無法讀取。請先更新共用此資料庫的程式。視角只能限制 Afterward 的資料，外部工具與先前對話仍須分開管理。

### 對下次工作有什麼幫助？

| 遇到的事 | 下次怎麼用 |
| --- | --- |
| 上次匯出的相簿換一台電腦就打不開 | 做離線展覽時，先想起該在看不到原始檔的環境驗收。線上預覽可以排除這條規則。 |
| 「等四份人聲收齊、確認觀眾，再提醒我」 | 條件都符合才提出一次。收到提醒和做完事情分開記。 |
| 前一個 Agent 停在第 17 批 | 用鍵名取回結構化進度，檢查版次再接續。兩個程序同時改同一版，後送的更新會收到衝突。 |
| 這次要給公開觀眾看 | 用公開範圍試查，確認私下的素材不會出現在候選裡。 |

### 能不能把默契帶到新的素材？

一個例子是「留那兩下」。剪家族影片時，這句話代表保留最像本人的小動作。換了一支生日影片，Agent 可以把這個原則用在爸爸許願前偷看媽媽的那一眼。那一眼仍須在新素材裡找到。若用途是器材操作教學，就略過這條經驗。

這套工具也能只儲存新版次的 JSON、原始位元組和具名向量。Agent 不必先把狀態翻成自然語言。查詢可只回傳引用，核對用途後再載入原值。

## 先試用，不碰工作資料

從 [Releases](https://github.com/phenomenoner/afterward-memory/releases/latest) 下載 `afterward-<版本>.zip` 並解壓，或執行下列指令取得程式碼。

```sh
git clone https://github.com/phenomenoner/afterward-memory.git
cd afterward-memory
```

使用具備內建 SQLite、FTS5 與 Intl.Segmenter 的 **Node.js 24.13.0 以上**。核心在 Windows 的 Node 24.13.0 上實測，無須安裝 npm 套件、提供 API 金鑰或架設資料庫伺服器。多語模型可另外安裝一次。以下命令從解壓後含有這份 README 的資料夾執行。

```powershell
node --version
node ./afterward.mjs demo
node ./afterward.mjs studio --demo
```

第二個命令重播半年後的聯想、更正、提醒和遺忘。第三個命令啟動**獨立示範資料庫**及本機管理頁，在同一台電腦的瀏覽器開啟終端機顯示的完整網址。網址含臨時金鑰，請勿轉傳。

1. 點「家族影片的片頭」，查看聯想和兩筆依據。把試查範圍改成「公開」，原本的家庭素材會消失。
2. 結束試查，選「提醒」，回報「素材更新」。缺一個條件時不提醒，兩項成立才提出一次，另有完成與取消操作。
3. 選 `audio/peaks` 可以看位元組預覽，`audio/edits` 可以展開 JSON。
4. 選原始經歷，試著更正或預覽遺忘。請核對受影響的識別碼，按下確認才會移除。

按 Ctrl+C 關閉程式。正常關閉會清掉這次的示範資料，強制中止可能留下暫存檔。示範模式請只使用合成資料。Node 24 可能在 stderr 顯示內建 SQLite 的實驗性功能提示，不影響標準輸出的 JSON。

另外兩個可以直接跑的示例都使用暫存資料。

```powershell
node ./examples/replay.mjs
python ./examples/python_agent.py
```

第一個對照兩種敲碗的意義、換素材後的默契和 Agent 從失敗中學到的檢查方式。第二個只需 Python 3.9 以上的標準函式庫，透過兩次全新的 MCP 連線，以 3 維特徵找回 8 個位元組並驗證雜湊。這些是固定情境重播，沒有呼叫生成模型。

## 本機多語混合搜尋

「會議」和「meeting」沒有相同字詞。Afterward 會同時找出字詞相符、語意相近和角色互補的記憶。找專案代號時，SQLite FTS5 能比對原字詞。換個說法或語言時，本機多語嵌入模型（embedding）能用向量比對意思。兩條路都可以查到同一筆原文，來源和使用條件仍然有效。

安裝一次，同一位使用者的 CLI、MCP、SDK 和 Studio 即可共用模型。在含有 README 的目錄執行以下指令。

```powershell
npm run setup:model
node ./afterward.mjs model
node ./examples/multilingual.mjs
```

`model` 顯示 `ready` 代表本機推論成功。[多語範例](examples/multilingual.mjs) 在暫存工作區實際寫入一句中文，再用英文查詢，不讀取你的專案記憶。

```text
Question: When is our meeting?
Keywords: 0
Hybrid: 將會議改到下星期五的下午。
Reason: embedding
```

這裡的 `embedding` 表示語意比對找到了原文。若中文關鍵字也命中，`reason` 還會包含 `words`。

預設是 [多語 MiniLM](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) 的 [量化 ONNX 版](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2)。模型卡列出 50 種語言。安裝時會從 Hugging Face 下載指定版本的模型和分詞器，驗證 SHA-256，並用 npm 安裝鎖定版本的 JavaScript 與 WebAssembly 套件。模型與分詞器合計約 135 MB。若檔案已備妥且 npm 快取完整，可用 `npm run setup:model -- --from PATH --offline`。

### 已經有舊記憶嗎？

重新連接 MCP 後，新寫入的一般文字記憶會自動建立 384 維向量。舊記憶仍可用關鍵字查詢。如需補建，將下方路徑換成實際工作區，再指定原有的 profile 和存取層級。

```powershell
node ./afterward.mjs reindex --workspace "D:\Projects\Example" --profile default --audience project
```

這個指令只處理該層級目前可見的文字，跳過文件、事件提醒和已完成索引的記憶。查詢不會自動下載檔案或回填舊資料。日常推論在本機執行，向量與記憶一同存放在 SQLite。模型最多處理開頭 128 個 token，全文檢索仍涵蓋完整文字。語意相近的結果仍須通過原有的存取和使用條件。

要關閉自動向量搜尋，在啟動程式之前設定 `$env:AFTERWARD_EMBEDDING = "off"`。移除設定或改為 `local` 即可恢復。缺少模型或推論失敗時仍能用關鍵字、角色和手動向量。Codex 送出提示時只做快速關鍵字與事件檢查，完整搜尋由 `afterward_prepare` 執行。

## 選擇接入方式

| 使用情境 | 建議入口 | 工作區從哪裡來 |
| --- | --- | --- |
| 在 Codex 長期合作，希望有相關提示 | Codex 本機外掛 | 受信任的 Codex hook 事件與對話識別碼 |
| 其他支援 stdio 的 Agent 或指定單一專案 | 獨立 MCP | 宿主啟動時指定的絕對路徑 |
| 自己的 Node 程式、工具事件或原生資料 | JavaScript SDK | 程式建立 Afterward 實例時指定 |
| 人工試查、更正、檢查來源與遺忘 | CLI、Studio | 命令啟動時的目錄或 `--workspace` |

這些入口共用一個核心和資料格式。要共用同一筆記憶，必須使用相同的資料根目錄、實際工作目錄與 profile。每個宿主選一個 MCP 入口即可，避免載入兩套同名工具。

### 已有記憶，怎麼升版？

在原本登錄的 `afterward-local` 目錄放好新版，暫停寫入，執行 `npm run upgrade:codex`。程式會先驗證所有工作區的本機備份，才更新外掛，再核對更新前後的記憶檔案。更新後請確認兩個 hooks 並開新對話。正常升版會沿用原資料，無須逐筆匯回。

也可以用 `node ./afterward.mjs backup --audience private --all` 手動備份。`import` 會先預覽，只補回缺少的空間。要比對舊內容，請還原到另一個私人資料目錄。備份是明文，可能含有後來才遺忘的內容。詳見[升版、備份和匯回](UPGRADING.md)。

### 如何在 Codex 安裝記憶外掛？

將解壓後的資料夾放在打算長期保留的位置。先檢查[資料目錄的存取權限](#隱私與儲存)，尤其是共用電腦與第二顆硬碟。從該資料夾執行以下 PowerShell 命令會修改**你的 Codex 外掛清單**。只想先試用，可直接使用上面的 demo。

```powershell
codex plugin marketplace add (Get-Location).Path
codex plugin add afterward@afterward-local --json
```

在開啟的 Codex CLI 以 `/hooks` 檢查 Afterward 的 `SessionStart` 和 `UserPromptSubmit`。確認來源與指令符合預期，再信任這兩個 hook，開新對話送出提示。定義改動後，宿主可能要求重新檢查。[官方 hook 信任說明](https://learn.chatgpt.com/docs/hooks)

- `SessionStart` 建立新工作階段的初始狀態。`UserPromptSubmit` 依當回合的工作目錄、隱私選項與事件建立綁定。只有前者時，工具會回覆 `UNBOUND`。
- 提交要求時，hook 會檢查是否有相符線索、明確要求記住的語句或待辦事件。傳給 Agent 的是固定提示。原始記憶、提示原文與二進位資料不會插入 hook 的高優先權內容。
- `afterward:afterward` Skill 告訴 Agent 何時查詢、如何區分事實和推論、何時需要使用者證據。Agent 仍須呼叫工具才會保存內容。請不要假設每段對話都會寫入。
- Codex 版 MCP 會比對宿主附上的對話、回合識別與本機綁定。只有對話識別、超過六小時、缺少本次提示事件、profile 不合或工作區已移動時，工具會拒絕存取。請在目標工作區送出新的提示。其他宿主可使用下面的獨立 MCP。
- 相容性採用 `.codex-plugin/plugin.json`。本機驗證的 Codex CLI 0.162.1 對另一種根目錄格式的 hook 載入有差異，詳見[該版本的載入器](https://github.com/openai/codex/blob/rust-v0.162.1/codex-rs/core-plugins/src/loader.rs#L953-L963)。

更新時若有對話仍使用舊版 MCP，請在更新完成後開新對話。外掛會拒收格式不相容的回合綁定。這項保護只影響回合授權，不會移除記憶。

在 Windows、Node.js 24.13.0 與桌面版內附的 Codex 0.179.0-alpha.5.1 環境，實測能列出 16 個 MCP 工具。7 個離線回合共呼叫工具 12 次，涵蓋漏掉 hook、切換隱私模式、讀回位元組、工作區隔離、限制初判與只交接方法。啟動外部程序會花時間，系統負載高時可能延遲。外掛更新後，請再次檢查 hooks。

適合第一次使用的兩個提示，請分別在同一個工作區的新對話送出。

> 請使用 Afterward 記住一個專案做法。交付離線相簿時，先在讀不到原始素材的環境試開一張照片和一段聲音。線上預覽不適用。請回報實際記憶 ID。

> 這次離線相簿要交付了。用 Afterward 看看上次的經驗，指出一個會改變驗收方式的做法和它的來源。

### 如何接到其他 MCP Agent？

以下命令只在終端印出含絕對路徑的設定，不會修改其他工具。PowerShell 中將 `$project` 指向已存在的實際專案資料夾。

```powershell
$project = (Get-Location).Path
node ./afterward.mjs config --workspace "$project"
```

把輸出中的 `mcpServers.afterward` 合併到宿主的設定。採用其他格式的宿主只需使用相同的 `command` 和 `args`。這份設定會固定專案、資料位置、profile、可見範圍與模式。它含本機路徑，請勿直接公開。請為不同專案啟動各自的伺服器，避免把同一個固定工作區的設定套用到所有專案。

直接啟動的形式如下。伺服器等候換行分隔的 JSON-RPC，每個輸入框架上限 1 MiB，只在 stdout 傳輸協定訊息。

```powershell
node ./afterward.mjs mcp --workspace "$project"
```

MCP 提供 16 個工具。一般記憶工具有 `afterward_observe`、`afterward_prepare`、`afterward_fetch`、`afterward_explain`、`afterward_list`、`afterward_revise`、`afterward_reflect`、`afterward_signal`、`afterward_resolve`、`afterward_status`。視角工具有 `afterward_perspective`、`afterward_perspectives`、`afterward_deliver`、`afterward_judge`、`afterward_replay`、`afterward_compare`。支援傳統 initialize 流程與 [2026-07-28 逐次請求的版本資訊](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)。詳見 [Agent 資料與操作契約](AGENT-API.md)。

### 使用正式工作區

以下範例會寫入目前工作區的實際記憶。外掛檔案和記憶目錄分開管理，換掉外掛不會自動清空資料。

```powershell
$project = (Get-Location).Path
node ./afterward.mjs status --workspace "$project"
node ./afterward.mjs observe "離線交付前，在沒有原始檔的環境試開成品。" --kind procedure --source user --cues "離線交付,離線展覽" --avoid "線上預覽" --workspace "$project"
node ./afterward.mjs prepare "離線展覽要怎麼驗收？" --workspace "$project"
node ./afterward.mjs studio --workspace "$project"
```

想從套件目錄管理另一個專案，請把 `$project` 換成該專案的絕對路徑。`status` 的 `scope` 可用來確認是否與 Agent 在同一空間。`doctor` 檢查 SQLite 結構、外鍵、全文索引對應、資料長度與雜湊，無法判斷一段記憶是否符合事實。

## 隱私與儲存

**本機 SQLite 是明文資料庫**。請把資料放在只有獲准使用者能讀寫的本機資料夾。不要存密碼、金鑰、敏感第三人材料、完整提示或完整對話。外掛本身不連遠端模型。透過 MCP 回傳的內容可能進入宿主、模型供應商與其紀錄，接入前請確認宿主的資料規則。請勿讓不受信任的程序讀寫儲存目錄。

| 控制 | 效果 |
| --- | --- |
| `[[afterward:off]]` 或 `[[afterward:withhold]]` | 本回合停用，查詢回空，阻擋內容讀寫 |
| `[[afterward:incognito]]` | 可以讀取，禁止新增、改寫、登記結果與提醒 |
| `[[afterward:public]]` | 限讀公開資料，禁止寫入 |
| `prepare.exclude` | 這一次決定略過指定記憶及其衍生推論，不修改資料 |
| `forget` | 本機管理端預覽後確認，刪除原記錄、相依記錄、舊版本、回饋、索引與資料值 |

方括號指令只在 Codex 的提示 hook 收到時生效。中文與英文自然語句另有保守判斷，可能誤判。獨立 MCP、CLI 與 SDK 由宿主使用 `mode` 和 `audience` 設定。這些控制只管 Afterward，無法關閉宿主本身的記錄或模型已有的上下文。

- 資料根目錄可用絕對路徑 `AFTERWARD_HOME` 指定。Windows 優先使用已存在的 `D:\Users\<帳號>\AppData\Local` 下的 `Afterward`，若無則使用使用者目錄下的 `AppData\Local\Afterward`。其他平台使用 `$XDG_DATA_HOME/afterward` 或 `~/.local/share/afterward`。
- 記憶資料庫在 `spaces/<工作區與 profile 雜湊>/memory.sqlite`。預設 profile 為 `default`，同一 Git 儲存庫的不同目錄或 worktree 預設各自分開。Codex 的 `threads` 目錄保存雜湊識別碼、工作區路徑、模式及到期資訊。綁定過期後拒絕使用，但檔案仍可能留在磁碟。
- `public`、`project`、`private` 是由窄到寬的讀取上限，預設 `project`。新資料寫入宿主指定的層級。查詢可以縮小範圍。這是應用層隔離，共用同一 OS 帳號的程式仍可能直接讀檔。
- Studio 綁定 IPv4 本機回送位址和隨機埠，檢查來源與 Bearer 金鑰，僅載入隨附資源。金鑰留在該分頁的 sessionStorage 供重載，結束伺服器後失效。不要把管理頁轉發到網路上。
- 過期、撤回、已完成與更正造成的失效都會停止一般取用。要看舊版或確實移除，請使用 `inventory`、`history`、`forget` 或管理頁。遺忘後保留帶密鑰的防重播指紋，不保留被移除的原始記憶內容。外部檔案、備份、主機對話和已交給模型的資料仍須另外處理。這套機制不保證作業系統或儲存媒體的鑑識級抹除。

## 常見問題

**需要先架好向量資料庫嗎？** 不需要。中文斷詞、FTS5、角色配對、修正與提醒都能本機運作。安裝預設多語模型後，文字可同時用關鍵字和語意搜尋。也可以傳入自有模型產生的向量。SQLite 會逐筆比對同一向量空間內的可見候選。若查詢變慢，先量測模型推論和向量比對各花多久，再評估是否需要建立近似最近鄰索引。

**它會自己閱讀所有舊對話嗎？** 預設不會。由使用者、Agent 或宿主挑選獲准保留的內容。請勿把未審核的對話、權杖或第三人資料整批塞進模型。

**怎麼確認外掛真的接好了？** 在新對話請 Agent 呼叫 `afterward_status`。Codex 版應回傳 `"binding":"codex-turn"`，也請比對工作區識別、讀取範圍和模式。看到 `UNBOUND` 時，請先確認這兩個 hooks 是否受信任，再於目標工作區送出新提示。

**什麼時候會主動提醒？** Codex 在提示裡發現事件名稱時，會請 Agent 查證。其他宿主可以直接從工作流程呼叫 `afterward_signal`。更正已送達的提醒會保留「已提醒」狀態。若想換個條件再提醒，請先結束原項目，再新增一筆。工具沒有常駐排程，不會自行發信或執行待辦。

**它會自己理解一段錄音的意義嗎？** 語意判斷由使用者、Agent 或專用工具提供。Afterward 用明確角色、條件、來源與向量連結經驗。提案先等確認，錯誤有地方可以改。

## 從原始碼驗證

```powershell
npm test
npm run verify:upgrade
npm run build
node ./scripts/measure.mjs
node ./scripts/verify-studio.mjs
node ./scripts/verify-codex.mjs
```

- `npm test` 使用臨時資料庫，涵蓋核心、stdio、機器狀態、存取限制及本機管理服務。`npm run build` 只收錄明確列出的原始碼與文件，產生 `out/afterward-<版本>.zip`、SHA-256 檔與封裝內的檔案雜湊清單。
- `measure.mjs` 寫入 1,000 筆合成記憶，再各測 100 次鍵名、文字、128 維向量查詢。量的是本機 SDK 操作，包含每次開啟 SQLite 的時間。
- 瀏覽器檢查需要已安裝的 Chrome、Edge 或 Chromium，可用 `AFTERWARD_BROWSER` 指定執行檔。使用隔離的瀏覽器設定與示範資料。
- Codex 檢查需要 Codex CLI，可用 `AFTERWARD_CODEX_BIN` 指定原生執行檔。檢查會使用隔離的臨時主目錄、本機 marketplace、已安裝的 hook 命令和 app-server，預設以合成事件驗證。
- 檢閱隨附測試程式與外掛後，可執行 `node ./scripts/verify-codex.mjs --test-turn`。程式在隔離的測試主目錄內，先確認未授信時會拒絕存取，再登記兩條 hook 的信任雜湊。全程使用本機固定回應，驗證 7 個回合的行為與回合外的拒絕存取。測試不使用個人 Codex 登入資料，也無法衡量模型的判斷品質。
