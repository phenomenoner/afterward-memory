# 升版與匯回記憶 · Upgrades and recovery

[English](#upgrades-and-recovery) · [回到說明](README.md)

換一個版本，仍然要記得曾經做過的事，也要記得哪些事已經決定忘掉。Afterward 把外掛程式和記憶分開存放。更新通常可以直接沿用現有記憶。看到空白清單時，先核對資料目錄、工作區路徑和設定檔，再考慮還原。

## 更新 Codex 外掛

1. 暫停寫入，關閉正在使用這份資料的 Studio 或其他寫入端。確認 `AFTERWARD_HOME` 仍指向原來的私人目錄。使用預設值時不必設定。資料應放在程式套件和 Codex 外掛快取以外。
2. 確認新版套件來自可信來源，使用已登錄為 `afterward-local` 的長期目錄。在含有這份說明的目錄執行以下指令。它會更新本機 Codex 外掛。

```sh
node ./scripts/upgrade-codex.mjs --apply
```

也可執行 `npm run upgrade:codex`。若要指定桌面版內附的命令列程式，請把 `AFTERWARD_CODEX_BIN` 指向該執行檔的絕對路徑。

3. 先看到 `backed-up`，其中的 `backup` 是已驗證備份的完整路徑。接著看到 `installed` 和 `memoryUnchanged: true`，表示外掛檔案核對相符，更新前後記憶檔案的雜湊也相同。回到 Codex 檢查並信任兩個 hooks，再開新對話。
4. 用原本的工作區和設定檔執行 `status` 和 `doctor`，確認 `persisted`、`integrity` 和 `indexAligned` 都是 `true`，再取回一筆你認得的資料。若是空白工作區，`doctor` 可以通過，請務必同時看 `persisted` 和 `scope`。

**若中途停止**，未取得可驗證備份就不會呼叫安裝指令。看到 `backed-up` 後才出錯，請保留該路徑，先確認實際安裝版本、其他寫入端與資料目錄。程式不會自行把舊資料寫回。若原本完全沒有資料，請走[首次安裝](README.md#如何在-codex-安裝記憶外掛)。從其他主機或直接使用 Codex 的安裝指令更新時，請先手動備份。多個資料目錄要分開處理。

## 手動備份與檢查

這些是持有人從本機命令列執行的操作。請在正常模式下使用未綁定視角的程序。`--audience private` 涵蓋該空間的所有存取層級。`--all` 涵蓋同一個資料目錄裡所有工作區和設定檔。省略它時，指定 `--workspace` 和 `--profile` 就能只處理一個空間。

```sh
node ./afterward.mjs backup --audience private --all
node ./afterward.mjs backups --audience private
node ./afterward.mjs verify-backup --from "備份完整路徑" --audience private
```

把引號內的路徑換成 `backup` 回傳的資料夾。`verify-backup` 會檢查整份備份。資料留在原目錄時，`--from` 也接受 `backups` 列出的名稱。若要防範磁碟損壞，請自行將**完整備份資料夾**存放在另一個受保護的位置，並再次驗證。

## 先預覽，再匯回

假如原資料仍在，建議把備份還原到另一個空白的私人目錄，與現況分開看。以下以 PowerShell 為例。先把第一行換成備份的完整路徑。

```powershell
$source = "備份完整路徑"
$copy = Join-Path $HOME "Afterward-Recovered"
node ./afterward.mjs import --from $source --home $copy --audience private --all
```

預覽不會寫入。核對 `destination`、`missing` 和 `existing`。`restore` 與 `skip` 列出雜湊後的空間代號。**舊備份可能含有後來才遺忘的內容**。確認確實需要這份副本，再用本次預覽的 `confirm` 取代下方字串。全數略過時沒有確認碼。

```powershell
node ./afterward.mjs import --from $source --home $copy --audience private --all --confirm "本次預覽的確認碼"
node ./afterward.mjs doctor --home $copy --workspace "原工作區絕對路徑"
node ./afterward.mjs studio --home $copy --workspace "原工作區絕對路徑"
```

- 若原本使用不同的設定檔，讀取時請加上相同的 `--profile`。工作區代號由實際路徑與設定檔共同決定。換資料目錄可以保留代號，移動專案或重新命名設定檔則會改變代號。匯入不會把記憶指派給別的專案。
- 要補回原目錄中缺少的空間，預覽和確認時都省略 `--home`。已存在的空間資料夾一律略過，即使裡面只留下一份日誌或空檔。請先在另一個目錄復原，保留現有資料。
- 確認碼綁定備份、目的地、選取範圍和已有的空間。狀態變化時重新預覽。整批先驗證、再逐一發布完整空間。如果系統在發布途中中斷，重做預覽會略過已完成的空間。沒有自動合併或覆寫。
- 匯回請使用支援硬連結的本機檔案系統，並提供實際路徑，避開符號連結和目錄接合點。程式會先保留空間目錄，只在目的檔不存在時連入已驗證的整份資料，隨即移除暫存名稱。若中斷後目錄為空，或資料仍有兩個檔名，預覽會列在 `needsAttention`。請保留現況，另選支援硬連結的空白私人目錄重新匯回，核對後再處理中斷的副本。

## 備份涵蓋什麼

每個空間使用 [SQLite VACUUM INTO](https://www.sqlite.org/lang_vacuum.html#vacuuminto) 取得一致的已提交資料。各空間各自拍攝，跨空間一起更新時請先停寫。`backups` 目錄與 `spaces` 並列。每份備份包含 `manifest.json`、`manifest.sha256`，以及各空間獨立的 SQLite 檔。驗證涵蓋檔案雜湊、格式、空間代號、資料庫完整性、外鍵、索引對應和二進位資料。快照會保留當下的歷史版本、關聯、向量、視角及防重播指紋。模型、外掛、對話與回合授權都不會跟著匯入。

**請視同原始記憶保管。** 資料庫和快照都是本機明文。雜湊可以偵測損壞，無法證明來源可信。只開啟自己保管的可信備份。請限制目錄權限，別把它交給 Agent、上傳 Git 或公開分享。忘掉一筆記憶只會處理目前的資料庫。若要徹底移除，還需要另外處理早期備份、外部檔案與原先的對話。失敗時留下的 `.pending-`、`.restore-` 暫存資料也可能含有明文。

## 資料格式與開發規則

格式 1 在第一次授權寫入時轉換。一般格式 2 工作區繼續用格式 2。第一次建立視角時，現有資料庫才會升到格式 3。格式切換前自動備份目前的完整空間，原因標記為 `migration`。無法驗證就回滾該次寫入。空白新資料庫沒有舊資料可備份。要讓 0.1 或 0.2 讀取，請另行還原升版前的格式 2 快照。舊版看不到之後的新進度。請勿修改格式編號。

開發任何會改變持久資料的功能時，保留舊版測試樣本，新增使用案例，依序驗證舊版讀取、首次寫入、備份、隔離匯回、後續寫入和遺忘。新格式要補上舊程式拒讀的測試，並把新資料納入驗證。若資料要存到 SQLite 以外，必須同步處理備份、還原、權限和刪除。

自動備份早於該次寫入。若舊格式的第一次寫入最後因版次衝突而回滾，先前完成的明文快照會保留。重試可能留下多份相同內容，請用 `backups` 逐一確認保管範圍。

```sh
npm run verify:upgrade
npm run build
```

打包程式會在產生 ZIP 前執行相容性與匯回測試。已發佈的 0.2.0 合成資料和格式 1 測試必須執行，測試失敗或略過會停止打包。發佈前還要用上一版外掛在獨立資料目錄走一遍實際更新，確認新舊版本能各自讀取支援的資料、現有內容未被覆蓋，並用新對話檢查 hooks 與工具。

## Upgrades and recovery

Afterward stores memory separately from the plugin. A routine upgrade keeps using the same data. If the list looks empty, check the data home, original workspace path and profile first. An empty database can pass `doctor`. Check `persisted`, `scope` and a familiar record too.

### Updating the Codex plugin

Pause writers. Keep the original private data home outside the kit and the plugin cache. Use the new trusted kit at the directory already registered as `afterward-local`. Run `npm run upgrade:codex` or the command below. Set `AFTERWARD_CODEX_BIN` to an absolute executable path to select a particular Codex CLI.

```sh
node ./scripts/upgrade-codex.mjs --apply
```

This updates the local plugin. It checks the marketplace root, snapshots all scopes, verifies the archive and checks for changing memory files before installation. Keep the `backup` directory reported by `backed-up`. Look for `installed` and `memoryUnchanged: true`. These mean the installed plugin files matched and the memory file hashes matched across the update. Check the two hooks in Codex, open a fresh conversation and verify the original workspace with `status` and `doctor`.

If backup fails the installer will not run. If installation fails after the receipt, check the installed version and any concurrent writes before trying again. No automatic data rollback occurs. Use [first installation](README.en.md#install-in-codex) for a new home with no saved scopes. When using another installer or host, back up manually first. Treat multiple data homes separately.

### Backing up and restoring

Run these as the owner in a normal, unbound local CLI. `--audience private` includes every access tier. Use `--all` for every workspace and profile in a data home. Omit it and use `--workspace` and `--profile` to select one. Substitute your absolute snapshot directory for `BACKUP` and a new private data home for `COPY`.

```sh
node ./afterward.mjs backup --audience private --all
node ./afterward.mjs backups --audience private
node ./afterward.mjs verify-backup --from "BACKUP" --audience private
node ./afterward.mjs import --from "BACKUP" --home "COPY" --audience private --all
```

The preview writes nothing. Review `destination`, `restore` and `skip`. Earlier archives can contain material forgotten since capture. If you want the listed copies, use the returned `confirm` value in place of `DIGEST`. No token is issued if every scope is occupied.

```sh
node ./afterward.mjs import --from "BACKUP" --home "COPY" --audience private --all --confirm "DIGEST"
node ./afterward.mjs doctor --home "COPY" --workspace "ORIGINAL_WORKSPACE"
node ./afterward.mjs studio --home "COPY" --workspace "ORIGINAL_WORKSPACE"
```

Use the original canonical workspace path and profile. Scope IDs stay the same across data homes. Moving the project changes its identity. To restore missing scopes into the original home omit `--home` from both import commands. **Every existing scope directory is skipped**, even if empty or damaged. No row merge or overwrite occurs. Changes in the snapshot, destination or occupied scopes invalidate the preview. Verification precedes publication. Each scope becomes visible separately, so a new preview after interruption skips completed scopes.

### Privacy and compatibility

Restore to a local filesystem supporting hard links. Use canonical paths without symlink or junction ancestors. After reserving a new scope directory, the importer links a verified file only if the destination filename is still free, then removes the staging name. A crash can leave an empty directory or a second link. Preview lists these under `needsAttention`. Preserve them and recover into another private home before deciding what to retain.

[SQLite VACUUM INTO](https://www.sqlite.org/lang_vacuum.html#vacuuminto) captures committed data independently per scope. Pause writers for a consistent set. The `backups` directory sits alongside `spaces`. Each snapshot has a manifest, its SHA-256 digest and one file per scope. Verification checks file hashes, versions, scope identity, database integrity, foreign keys, index alignment and payload hashes. Revisions, links, vectors, sealed decisions and replay guards are retained. Models, plugin files, chats and turn permissions are excluded.

Snapshots are plaintext. Restrict access as carefully as for the original, including interrupted `.pending-` and `.restore-` directories. Use only trusted local archives. A checksum detects damage but cannot authenticate a source. For disk failure protection, copy the entire folder to a separate protected location and verify it again. Keep it out of Git, agent prompts and public storage. Forgetting affects the active database. Manage older backups and external copies separately.

An existing format 1 database upgrades on its first authorized write. Format 2 stays unchanged until the first perspective requires format 3. Each transition automatically snapshots the previous scope before migration and aborts on backup failure. For older clients, restore the earlier format 2 copy to another home. It cannot include later work. Never edit the version number.

### Developing a storage change

A rejected first write, such as a revision conflict, can roll back a format change after a complete plaintext snapshot has already been saved. Retrying may leave multiple snapshots. Review them with `backups` as part of your retention policy.

Keep the historical fixtures. Exercise old data, first write, a snapshot, isolated restore, a subsequent write, withdrawal and rejection by incompatible clients. Include any new persistent stores in recovery, access control and deletion. Run `npm run verify:upgrade`. The build repeats compatibility checks before packaging and rejects skipped tests. Before publishing, exercise the preceding release and the actual updater in an isolated home, then verify recovered records, current writes, hooks and tools in a fresh session.
