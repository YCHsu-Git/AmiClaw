// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
// WorkflowEngine — save / load / list / run named multi-step agent workflows.
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { createHash } from 'crypto';

export interface WorkflowStep {
  prompt: string;
  description?: string;
}

export interface Workflow {
  name: string;
  description: string;
  steps: WorkflowStep[];
  createdAt: string;
  lastRun?: string;
  runCount?: number;
}

// ── Run state (resume / cancel) ───────────────────────────────────────────────

export type RunStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'paused';

export interface StepResult {
  stepIndex: number;
  description?: string;
  status: 'completed' | 'failed' | 'skipped';
  summary?: string;
  completedAt: string;
}

export interface WorkflowRun {
  runId: string;
  workflowName: string;
  /** SHA-256 of the workflow definition at run creation — used to detect definition changes on resume. */
  workflowHash: string;
  status: RunStatus;
  /** 0-based index of the NEXT step to execute. */
  currentStep: number;
  totalSteps: number;
  stepResults: StepResult[];
  startedAt: string;
  updatedAt: string;
  error?: string;
}

function getWorkflowsDir(): string {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const root = folders[0]?.uri.fsPath ?? process.env['HOME'] ?? '.';
  return path.join(root, '.amiclaw', 'workflows');
}

function getRunsDir(): string {
  return path.join(getWorkflowsDir(), 'runs');
}


/** Validates a Workflow object; throws a descriptive Error on invalid input. */
export function validateWorkflow(wf: Partial<Workflow>): asserts wf is Workflow {
  if (!wf.name?.trim()) { throw new Error('Workflow 名稱不得為空'); }
  if (!wf.description?.trim()) { throw new Error('Workflow 說明不得為空'); }
  if (!Array.isArray(wf.steps) || wf.steps.length === 0) { throw new Error('Workflow 至少需要一個步驟'); }
  for (let i = 0; i < wf.steps.length; i++) {
    if (!wf.steps[i]?.prompt?.trim()) { throw new Error(`步驟 ${i + 1} 的 prompt 不得為空`); }
  }
}
/** 舊版檔名規則（僅保留 ASCII / 中文）：用來讀取既有檔案；新檔名見 sanitizeName */
function legacySanitizeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]/g, '_').slice(0, 60);
}

/**
 * 工作流程名稱 → 檔名。保留所有語系的文字（\p{L}\p{N}）；只要有任何字元被替換，就附加名稱雜湊：
 * 先前日文 / 韓文 / 西里爾文名稱會全部變成 `______`，不同名稱互相覆蓋同一個檔案。
 */
function sanitizeName(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}_\-]/gu, '_').slice(0, 60);
  if (cleaned === name) { return cleaned; }
  return `${cleaned}-${createHash('sha1').update(name).digest('hex').slice(0, 6)}`;
}

function workflowHash(wf: Workflow): string {
  return createHash('sha256')
    .update(JSON.stringify(wf.steps))
    .digest('hex')
    .slice(0, 12);
}

// ── Workflow CRUD ─────────────────────────────────────────────────────────────

export async function saveWorkflow(workflow: Workflow): Promise<void> {
  const dir = getWorkflowsDir();
  validateWorkflow(workflow);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${sanitizeName(workflow.name)}.json`);
  await fs.writeFile(file, JSON.stringify(workflow, null, 2), 'utf8');
}

export async function loadWorkflow(name: string): Promise<Workflow | null> {
  // 先找新檔名，再回退舊檔名（既有使用者已儲存的工作流程）
  for (const base of [sanitizeName(name), legacySanitizeName(name)]) {
    try {
      const raw = await fs.readFile(path.join(getWorkflowsDir(), `${base}.json`), 'utf8');
      const wf = JSON.parse(raw) as Workflow;
      if (wf && wf.name === name) { return wf; }   // 舊檔名可能被別的名稱佔用：名稱不符就不是它
    } catch { /* try next */ }
  }
  return null;
}

export async function listWorkflows(): Promise<Workflow[]> {
  const dir = getWorkflowsDir();
  try {
    const files = (await fs.readdir(dir)).filter(f => f.endsWith('.json'));
    const results = await Promise.all(files.map(async f => {
      try { return JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')) as Workflow; }
      catch { return null; }
    }));
    return results.filter((w): w is Workflow => w !== null);
  } catch { return []; }
}

export async function deleteWorkflow(name: string): Promise<void> {
  // 新舊兩種檔名都嘗試（只刪除名稱確實相符的檔案）
  for (const base of [sanitizeName(name), legacySanitizeName(name)]) {
    const file = path.join(getWorkflowsDir(), `${base}.json`);
    try {
      const wf = JSON.parse(await fs.readFile(file, 'utf8')) as Workflow;
      if (wf && wf.name === name) { await fs.unlink(file); }
    } catch { /* ignore */ }
  }
}

// ── Run persistence (resume / cancel) ────────────────────────────────────────

export async function createRun(wf: Workflow): Promise<WorkflowRun> {
  const runsDir = getRunsDir();
  await fs.mkdir(runsDir, { recursive: true });
  const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const run: WorkflowRun = {
    runId, workflowName: wf.name, workflowHash: workflowHash(wf),
    status: 'running', currentStep: 0, totalSteps: wf.steps.length,
    stepResults: [], startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  await _saveRun(run);
  // Update workflow's lastRun + runCount
  wf.lastRun = run.startedAt;
  wf.runCount = (wf.runCount ?? 0) + 1;
  await saveWorkflow(wf);
  return run;
}

/**
 * runId 會被拼成檔案路徑（`${runId}.json`），而它來自 LLM 產生的工具參數：
 * 只接受單純的識別字元，避免 `../../x` 這類路徑穿越，也避免讀到非 run 的 JSON 檔。
 */
export function isValidRunId(runId: unknown): runId is string {
  return typeof runId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(runId);
}

/** 所有步驟都已有結果且沒有任何失敗（失敗的步驟重試成功後會被新結果取代） */
export function isRunFinished(run: WorkflowRun): boolean {
  for (let i = 0; i < run.totalSteps; i++) {
    const r = run.stepResults.find(x => x.stepIndex === i);
    if (!r || r.status === 'failed') { return false; }
  }
  return true;
}

export async function loadRun(runId: string): Promise<WorkflowRun | null> {
  if (!isValidRunId(runId)) { return null; }
  try {
    const raw = await fs.readFile(path.join(getRunsDir(), `${runId}.json`), 'utf8');
    return JSON.parse(raw) as WorkflowRun;
  } catch { return null; }
}

export async function listRuns(workflowName?: string): Promise<WorkflowRun[]> {
  const dir = getRunsDir();
  try {
    const files = (await fs.readdir(dir)).filter(f => f.endsWith('.json'));
    const runs = await Promise.all(files.map(async f => {
      try { return JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')) as WorkflowRun; }
      catch { return null; }
    }));
    const valid = runs.filter((r): r is WorkflowRun => r !== null);
    const filtered = workflowName ? valid.filter(r => r.workflowName === workflowName) : valid;
    return filtered.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  } catch { return []; }
}

/** Record a step completion and advance currentStep. */
export async function saveRunStep(runId: string, result: StepResult): Promise<WorkflowRun | null> {
  const run = await loadRun(runId);
  if (!run) return null;
  // step_index 來自 LLM：超出範圍（例如 999）先前會讓整個 run 被視為「全部完成」，之後 Resume 還會跳過真正失敗的步驟
  if (!Number.isInteger(result.stepIndex) || result.stepIndex < 0 || result.stepIndex >= run.totalSteps) {
    throw new Error(`step_index ${result.stepIndex} 超出範圍（此工作流程共 ${run.totalSteps} 步，索引為 0–${run.totalSteps - 1}）`);
  }
  // Replace if already present (idempotent), otherwise append
  const idx = run.stepResults.findIndex(r => r.stepIndex === result.stepIndex);
  if (idx >= 0) { run.stepResults[idx] = result; } else { run.stepResults.push(result); }
  if (result.status === 'failed') {
    // 失敗的步驟不推進 currentStep（Resume 時才會從這一步重新開始），run 標為 paused
    run.status = 'paused'; run.error = result.summary;
  } else {
    run.currentStep = Math.max(run.currentStep, result.stepIndex + 1);
    // 先前失敗的步驟重試成功後，若已無其他失敗步驟，run 要回到 running（先前會一直停在 paused）
    if (run.status === 'paused' && !run.stepResults.some(r => r.status === 'failed')) { run.status = 'running'; run.error = undefined; }
  }
  run.updatedAt = new Date().toISOString();
  await _saveRun(run);
  return run;
}

/** Mark a run as completed / failed / cancelled. */
export async function finalizeRun(runId: string, status: Exclude<RunStatus, 'running' | 'paused'>, error?: string): Promise<void> {
  const run = await loadRun(runId);
  if (!run) return;
  run.status = status;
  if (error) run.error = error;
  run.updatedAt = new Date().toISOString();
  await _saveRun(run);
}

export async function cancelRun(runId: string): Promise<WorkflowRun | null> {
  const run = await loadRun(runId);
  if (!run) return null;
  if (run.status !== 'running' && run.status !== 'paused') return run;
  run.status = 'cancelled';
  run.updatedAt = new Date().toISOString();
  await _saveRun(run);
  return run;
}

async function _saveRun(run: WorkflowRun): Promise<void> {
  if (!isValidRunId(run.runId)) { throw new Error('無效的 runId，拒絕寫入'); }
  const dir = getRunsDir();
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${run.runId}.json`), JSON.stringify(run, null, 2), 'utf8');
}

// ── Prompt builder ────────────────────────────────────────────────────────────

/** Build a coordinator prompt that runs a workflow's steps in sequence.
 *  When `run` is supplied, skips already-completed steps and shows progress. */
export function buildWorkflowCoordinatorPrompt(workflow: Workflow, run?: WorkflowRun, forWorker = false): string {
  const doneSet = new Set((run?.stepResults ?? [])
    .filter(r => r.status === 'completed')
    .map(r => r.stepIndex));
  const startFrom = run?.currentStep ?? 0;
  const runIdNote = run ? `\n[RunID: ${run.runId} — 完成後請呼叫 workflow_step_done 回報每步結果]` : '';
  const resumeNote = startFrom > 0
    ? `\n⚠️ 已完成步驟 1–${startFrom}（共 ${workflow.steps.length} 步），從步驟 ${startFrom + 1} 繼續執行。`
    : '';

  const stepList = workflow.steps.map((s, i) => {
    const done = doneSet.has(i);
    const prefix = done ? `~~步驟 ${i + 1}~~（已完成）` : `步驟 ${i + 1}${s.description ? ' — ' + s.description : ''}`;
    return done ? prefix : `${prefix}：${s.prompt}`;
  }).join('\n');

  return `執行工作流程「${workflow.name}」：\n${workflow.description}${resumeNote}${runIdNote}\n\n請依序執行以下 ${workflow.steps.length} 個步驟${startFrom > 0 ? `（跳過已完成的步驟 1–${startFrom}）` : ''}，${forWorker ? '每個步驟直接使用你的工具完成（你是 Worker，沒有 spawn_worker 可用）' : '每個步驟用 spawn_worker 委派執行'}：\n\n${stepList}\n\n每個步驟完成後，呼叫 workflow_step_done(run_id="${run?.runId ?? ''}", step_index=<步驟索引>, summary=<摘要>, status="completed"|"failed")。所有步驟完成後${forWorker ? '呼叫 report_result 回報結果摘要' : '呼叫 coordinator_done 並摘要結果'}。`;
}

