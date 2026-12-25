# 更新紀錄

## 1.2.3
- 新增：手機介面（PWA 與 Android App）可查看並切換模型；執行中的 Agent 不允許切換。
- 修正：Android App 更新前先比對簽章，簽章不同時明確說明原因並引導重新安裝，不再只看到系統的「未安裝」。

## 1.2.2
- 修正：Coordinator 任務清單中 blocked/failed 的任務會永遠顯示⏳「執行中」，實際上 agent 已經停手在等你回應，看起來像卡死。

## 1.2.1
- 修正：fetch_url / http_request 逾時只偵測 socket 閒置，伺服器緩慢回應時可能永遠卡住；改為硬性總時限。
- 修正：網頁擷取類工具（fetch_url / http_request / browser_navigate / browser_screenshot / browser_script）執行過久時畫面上完全沒有進度提示，看起來像卡死。

## 1.2.0
- 新增：Agent 工具載入模式（auto/compact/full），32K 視窗預設只送核心工具，其餘由 search_tools 動態解鎖，省下約 9K token。
- 新增：Jira/Jenkins/WhatsApp 的工具說明與定義只在對應設定有填時才放進系統提示與請求，進一步節省 token。
- 變更：numCtx 預設值由 32768 提高為 131072。
- 精簡：移除未使用的 Whisper 設定；簡易檢視改為 14 個重點項目。

## 1.1.0
- 新增：Agent 修改檔案前自動備份，可從命令面板還原。
- 新增：Docker 沙盒改為詢問式（預設無網路、不掛載），並加入惡意行為警告。
- 新增：手機遠端主控台與 Android App（多實例清單、自動更新）。
- 新增：Teams 智能管家與共同記憶（可修改名稱、用詞、習慣）。
- 修正：WhatsApp 本人訊息誤判、重連失敗通知、問候語重複；遠端 shell 預設需桌面核准。
