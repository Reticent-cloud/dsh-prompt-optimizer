/**
 * Host half of dsh-prompt-optimizer.
 *
 * 浏览器半侧负责输入框星芒按钮和「设置 → 提示词优化」页；真正的改写走这里的本地路由：
 *   POST /dsh-prompt-optimizer/optimize  { text } -> { ok: true, text } | { ok: false, code, message }
 *
 * 提示词正文优先读用户配置（<DSH_HOME>/dsh-prompt-optimizer/prompts.json），
 * 未配置或配置不可用时回退到内置默认值，保证行为与改动前一致。
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const ROUTE_PREFIX = '/dsh-prompt-optimizer';
const MAX_INPUT_CHARS = 8000;
const MAX_BODY_BYTES = 64 * 1024;
const TIMEOUT_MS = 45 * 1000;
const CONFIG_VERSION = 1;

/** 单条提示词正文的长度上限（字符）。 */
export const MAX_PROMPT_CHARS = 2000;

/** 星芒按钮改写草稿时使用的内置默认提示词。 */
const DEFAULT_OPTIMIZE_PROMPT = [
  '你是提示词工程师。你的唯一任务是重写用户的原始需求，不要执行它。',
  '',
  '【原始需求】',
  '{{user_input}}',
  '',
  '【重写规则】',
  '1. 识别真实意图：区分"用户说的"与"用户要的"。若含义含混，取最合理解释。',
  '2. 补齐六要素：角色 / 目标 / 输入 / 约束 / 输出格式 / 验收标准。',
  '缺哪项补哪项，但不得虚构用户未提供的事实。',
  '3. 消除模糊：把"好看、快点、优化一下、专业一点"这类词',
  '替换成可判定的标准（如"不超过 800 字""响应 P95 < 200ms""列出 3 个方案并给取舍理由"）。',
  '4. 结构化为：目标 → 输入 → 步骤 → 约束 → 输出格式 → 自检清单。',
  '5. 保留用户明确提出的所有要求，一条都不能删。',
  '6. 如果原始需求已经足够清晰，只做最小改写。',
  '不要为了显得努力而扩写。',
  '',
  '【输出】',
  '只输出重写后的提示词正文，不要解释你改了什么。',
  '若做了假设，在最后单独一行写：【假设】xxx',
  '没有假设则省略该行。',
].join('\n');

/**
 * 插件里所有交给模型的提示词。新增提示词时在这里登记一条，
 * 设置页与接口会自动带上它；正文默认值必须与改动前完全一致。
 */
export const PROMPT_DEFINITIONS = Object.freeze([
  Object.freeze({
    id: 'optimize',
    name: '提示词优化',
    nameEn: 'Prompt rewrite',
    description: '点击星芒按钮时使用的改写指令；{{user_input}} 会替换为输入框里的草稿原文。',
    defaultText: DEFAULT_OPTIMIZE_PROMPT,
  }),
]);

/** @returns {{ version: number, prompts: Record<string, { text: string }> }} 空配置。 */
export function emptyConfig() {
  return { version: CONFIG_VERSION, prompts: {} };
}

/**
 * @param {string} id - 提示词标识。
 * @returns {(typeof PROMPT_DEFINITIONS)[number] | undefined} 定义。
 */
export function findPromptDefinition(id) {
  return PROMPT_DEFINITIONS.find((definition) => definition.id === id);
}

/**
 * 只保留已知提示词、非空且不超长的自定义正文；未知字段一律丢弃。
 * @param {unknown} raw - 从磁盘或请求读到的原始配置。
 * @returns {{ version: number, prompts: Record<string, { text: string }> }} 规范化配置。
 */
export function normalizeConfig(raw) {
  const source =
    raw !== null && typeof raw === 'object' && raw.prompts !== null && typeof raw.prompts === 'object'
      ? raw.prompts
      : {};
  const prompts = {};
  for (const definition of PROMPT_DEFINITIONS) {
    const entry = source[definition.id];
    const text =
      typeof entry === 'string'
        ? entry
        : entry !== null && typeof entry === 'object' && typeof entry.text === 'string'
          ? entry.text
          : undefined;
    if (typeof text === 'string' && text.trim() !== '' && text.length <= MAX_PROMPT_CHARS) {
      prompts[definition.id] = { text };
    }
  }
  return { version: CONFIG_VERSION, prompts };
}

/**
 * 运行时取提示词正文：有用户配置用用户配置，否则用内置默认值。
 * @param {(typeof PROMPT_DEFINITIONS)[number]} definition - 提示词定义。
 * @param {unknown} config - 规范化配置。
 * @returns {string} 正文。
 */
export function resolvePromptText(definition, config) {
  const stored = config?.prompts?.[definition.id]?.text;
  if (typeof stored === 'string' && stored.trim() !== '') return stored;
  return definition.defaultText;
}

/**
 * @param {(typeof PROMPT_DEFINITIONS)[number]} definition - 提示词定义。
 * @param {unknown} config - 规范化配置。
 * @returns {boolean} 是否存在用户配置。
 */
export function isPromptCustom(definition, config) {
  const stored = config?.prompts?.[definition.id]?.text;
  return typeof stored === 'string' && stored.trim() !== '';
}

/**
 * 设置页与接口共用的视图：默认值、当前生效值、是否自定义。
 * @param {unknown} config - 规范化配置。
 * @returns {Array<object>} 提示词视图。
 */
export function promptView(config) {
  return PROMPT_DEFINITIONS.map((definition) => ({
    id: definition.id,
    name: definition.name,
    nameEn: definition.nameEn,
    description: definition.description,
    text: resolvePromptText(definition, config),
    defaultText: definition.defaultText,
    isCustom: isPromptCustom(definition, config),
  }));
}

/**
 * @param {unknown} id - 提示词标识。
 * @param {unknown} text - 候选正文。
 * @returns {{ ok: true } | { ok: false, code: string, message: string }} 校验结果。
 */
export function validatePromptText(id, text) {
  if (typeof id !== 'string' || findPromptDefinition(id) === undefined) {
    return { ok: false, code: 'unknown-id', message: 'Unknown prompt id' };
  }
  if (typeof text !== 'string') {
    return { ok: false, code: 'invalid', message: 'Prompt text must be a string' };
  }
  if (text.trim() === '') {
    return { ok: false, code: 'empty', message: 'Prompt text is empty' };
  }
  if (text.length > MAX_PROMPT_CHARS) {
    return { ok: false, code: 'too-long', message: `Prompt exceeds ${MAX_PROMPT_CHARS} characters` };
  }
  return { ok: true };
}

/**
 * 删除一条自定义配置（恢复默认），返回新对象，不改动入参。
 * @param {unknown} config - 规范化配置。
 * @param {string} id - 提示词标识。
 * @returns {{ version: number, prompts: Record<string, { text: string }> }} 新配置。
 */
export function removePromptOverride(config, id) {
  const next = normalizeConfig(config);
  delete next.prompts[id];
  return next;
}

/**
 * 把草稿填进提示词正文；用函数式替换，草稿里的 `$&` 等字符不会被误解析。
 * @param {string} template - 含 `{{user_input}}` 的提示词正文。
 * @param {string} text - 草稿原文。
 * @returns {string} 填好的提示词。
 */
export function buildPrompt(template, text) {
  return template.replace('{{user_input}}', () => text);
}

/**
 * 配置文件的默认位置：`<DSH_HOME>/dsh-prompt-optimizer/prompts.json`。
 * @returns {string} 绝对路径。
 */
export function configFilePath() {
  return join(resolveDshHome(), 'dsh-prompt-optimizer', 'prompts.json');
}

/** @returns {string} DSH home 目录。 */
function resolveDshHome() {
  if (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME !== '') {
    return process.env.DSH_HOME;
  }
  if (typeof process.env.DSH_PROFILE_DIR === 'string' && process.env.DSH_PROFILE_DIR !== '') {
    return resolve(process.env.DSH_PROFILE_DIR, '..', '..');
  }
  return join(homedir(), '.dsh');
}

/**
 * 读取并规范化配置文件；文件缺失、损坏或不可读时回退到空配置（即内置默认值）。
 * @param {string} file - 配置文件路径。
 * @returns {Promise<{ version: number, prompts: Record<string, { text: string }> }>} 配置。
 */
export async function readConfigFile(file) {
  try {
    const raw = await readFile(file, 'utf8');
    return normalizeConfig(JSON.parse(raw));
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn(`dsh-prompt-optimizer: cannot read ${file}:`, messageOf(error));
    }
    return emptyConfig();
  }
}

/**
 * 原子写配置：先写临时文件再 rename，避免写一半留下坏文件。
 * @param {string} file - 配置文件路径。
 * @param {unknown} config - 待写配置。
 * @returns {Promise<void>} 完成。
 */
export async function writeConfigFile(file, config) {
  const normalized = normalizeConfig(config);
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
  await rename(temp, file);
}

export const inject = ['webServer'];

/**
 * @param {object} ctx - Host plugin context.
 */
export function apply(ctx) {
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        handler: (req, res) => handleRequest(ctx, req, res),
      }),
    'dsh-prompt-optimizer: local routes',
  );
}

/**
 * @param {object} ctx - Host plugin context.
 * @param {import('node:http').IncomingMessage} req - Request.
 * @param {import('node:http').ServerResponse} res - Response.
 */
async function handleRequest(ctx, req, res) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const route = url.pathname.slice(ROUTE_PREFIX.length) || '/';

  try {
    if (route === '/optimize') {
      await handleOptimize(ctx, req, res);
      return;
    }
    if (route === '/prompts') {
      await handleList(req, res);
      return;
    }
    if (route === '/prompts/save') {
      await handleSave(req, res);
      return;
    }
    if (route === '/prompts/reset') {
      await handleReset(req, res);
      return;
    }
    sendJson(res, 404, { ok: false, code: 'not-found', message: 'Not found' });
  } catch (error) {
    sendJson(res, 500, { ok: false, code: 'config-failed', message: messageOf(error) });
  }
}

/**
 * @param {object} ctx - Host plugin context.
 * @param {import('node:http').IncomingMessage} req - Request.
 * @param {import('node:http').ServerResponse} res - Response.
 */
async function handleOptimize(ctx, req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, code: 'method', message: 'Use POST' });
    return;
  }

  const body = await readJsonBody(req);
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (text === '') {
    sendJson(res, 400, { ok: false, code: 'empty', message: 'Empty draft' });
    return;
  }
  if (text.length > MAX_INPUT_CHARS) {
    sendJson(res, 400, {
      ok: false,
      code: 'too-long',
      message: `Draft exceeds ${MAX_INPUT_CHARS} characters`,
    });
    return;
  }

  const config = await readConfigFile(configFilePath());
  const definition = findPromptDefinition('optimize');
  const template = resolvePromptText(definition, config);
  const result = await optimize(ctx, text, template);
  sendJson(res, result.ok ? 200 : 503, result);
}

/**
 * @param {import('node:http').IncomingMessage} req - Request.
 * @param {import('node:http').ServerResponse} res - Response.
 */
async function handleList(req, res) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { ok: false, code: 'method', message: 'Use GET' });
    return;
  }
  const config = await readConfigFile(configFilePath());
  sendJson(res, 200, { ok: true, prompts: promptView(config), maxChars: MAX_PROMPT_CHARS });
}

/**
 * @param {import('node:http').IncomingMessage} req - Request.
 * @param {import('node:http').ServerResponse} res - Response.
 */
async function handleSave(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, code: 'method', message: 'Use POST' });
    return;
  }
  const body = await readJsonBody(req);
  const id = typeof body?.id === 'string' ? body.id : '';
  const text = typeof body?.text === 'string' ? body.text : '';
  const verdict = validatePromptText(id, text);
  if (verdict.ok !== true) {
    sendJson(res, 400, verdict);
    return;
  }

  const file = configFilePath();
  const config = await readConfigFile(file);
  config.prompts[id] = { text };
  await writeConfigFile(file, config);
  sendJson(res, 200, { ok: true, prompts: promptView(config), maxChars: MAX_PROMPT_CHARS });
}

/**
 * @param {import('node:http').IncomingMessage} req - Request.
 * @param {import('node:http').ServerResponse} res - Response.
 */
async function handleReset(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, code: 'method', message: 'Use POST' });
    return;
  }
  const body = await readJsonBody(req);
  const id = typeof body?.id === 'string' ? body.id : '';
  if (id !== '' && findPromptDefinition(id) === undefined) {
    sendJson(res, 400, { ok: false, code: 'unknown-id', message: 'Unknown prompt id' });
    return;
  }

  const file = configFilePath();
  const config = id === '' ? emptyConfig() : removePromptOverride(await readConfigFile(file), id);
  await writeConfigFile(file, config);
  sendJson(res, 200, { ok: true, prompts: promptView(config), maxChars: MAX_PROMPT_CHARS });
}

/**
 * 用给定提示词正文调用一次模型，流式拼接文本。
 * @param {object} ctx - Host plugin context.
 * @param {string} text - 草稿。
 * @param {string} template - 已解析的提示词正文。
 * @returns {Promise<{ ok: boolean, text?: string, code?: string, message?: string }>} result.
 */
async function optimize(ctx, text, template) {
  const llm = ctx.get('llm');
  if (llm === undefined || typeof llm.stream !== 'function') {
    return { ok: false, code: 'no-llm', message: 'LLM service is unavailable' };
  }

  const selection = ctx.get('agentDefaultModel')?.currentSelection?.();
  if (selection === undefined || !selection.provider || !selection.model) {
    return { ok: false, code: 'no-model', message: 'No default conversation model is configured' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), TIMEOUT_MS);
  const prompt = buildPrompt(template, text);
  let output = '';
  try {
    const stream = llm.stream({
      provider: selection.provider,
      model: selection.model,
      ...(selection.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: selection.reasoningEffort }),
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: prompt }],
        },
      ],
      temperature: 0.3,
      maxTokens: 3000,
      signal: controller.signal,
    });

    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta') {
        output += chunk.text;
        continue;
      }
      if (chunk?.type === 'finish') {
        const kind = chunk.reason?.kind;
        if (kind === 'error' || kind === 'aborted') {
          throw new Error(chunk.reason?.failure?.message || `model call ${kind}`);
        }
      }
    }
  } catch (error) {
    if (controller.signal.aborted) {
      return { ok: false, code: 'timeout', message: 'Optimization timed out' };
    }
    return { ok: false, code: 'llm-failed', message: messageOf(error) };
  } finally {
    clearTimeout(timer);
  }

  output = cleanOutput(output);
  if (output === '') {
    return { ok: false, code: 'no-text', message: 'The model returned no text' };
  }
  return { ok: true, text: output };
}

/**
 * Remove the wrappers a model sometimes adds despite the instructions.
 * @param {string} raw - Accumulated model text.
 * @returns {string} the prompt body.
 */
function cleanOutput(raw) {
  let text = String(raw ?? '').trim();
  const fenced = /^```[\w-]*\uFEFF?\r?\n([\s\S]*?)\r?\n```$/u.exec(text);
  if (fenced !== null) text = fenced[1].trim();
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith('\u300c') && text.endsWith('\u300d'))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

/**
 * @param {import('node:http').IncomingMessage} req - Request.
 * @returns {Promise<unknown>} parsed JSON body.
 */
function readJsonBody(req) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body is too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolveBody(raw === '' ? {} : JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

/**
 * @param {import('node:http').ServerResponse} res - Response.
 * @param {number} status - HTTP status.
 * @param {unknown} payload - JSON payload.
 */
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

/**
 * @param {unknown} error - Thrown value.
 * @returns {string} human readable message.
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}
