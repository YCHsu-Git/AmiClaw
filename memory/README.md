# 提示詞記憶系統（Prompt Memory System）

本資料夾用於長期保存每一次提示詞（prompt）與執行結果的記錄，供後續回溯、分析與知識累積。

## 檔案位置

```
memory\
├── README.md            ← 本檔：記錄慣例說明
├── INDEX.md             ← 人工查閱用的 Markdown 索引（可讀表格）
└── logs\
    └── prompts.jsonl    ← 正式資料來源（JSONL，append-only）
```

## 記錄慣例（重要）

1. **Append-only 原則**：`logs/prompts.jsonl` 只允许「追加」新行，**永不覆寫、永不刪除既有記錄**。每次寫入以 `a`（append）模式開啟檔案。
2. **格式**：每行一個獨立 JSON 物件（JSON Lines 格式），一行一筆記錄，方便程式解析與 diff。
3. **編碼**：一律 UTF-8（無 BOM）。

## 記錄欄位定義

| 欄位 | 型別 | 說明 |
|------|------|------|
| `id` | int | 遞增整數，依檔內既有行數 +1，全域唯一 |
| `timestamp` | string | ISO 8601 時間戳（含時區偏移，本地時間） |
| `prompt` | string | 使用者提示詞**原文**（完整保留，不摘要、不改寫） |
| `result` | string | 執行結果摘要（做了什麼、關鍵發現、產出檔案） |
| `tags` | array | 分類標籤，小寫英文、以逗號區隔概念（如 `infrastructure`, `bugfix`, `refactor`） |

記錄範例（單行）：

```json
{"id": 1, "timestamp": "2026-12-05T20:49:20+08:00", "prompt": "提示詞原文…", "result": "結果摘要…", "tags": ["tag1", "tag2"]}
```

## 新增記錄流程

1. 讀取 `logs/prompts.jsonl` 最後一筆的 `id`（或計算總行數）。
2. 以 append 模式寫入一行新 JSON（欄位順序：id → timestamp → prompt → result → tags）。
3. 同步在 `INDEX.md` 表格新增對應列，並更新尾端的「最後更新」註記。

## 查詢方式

- **人工查閱**：直接開 `INDEX.md`（表格最易讀）。
- **程式解析**：逐行 `json.loads()` 讀取 `logs/prompts.jsonl`。
- **關鍵字搜尋**：對 jsonl 檔做全文搜尋，或依 `tags` 過濾。