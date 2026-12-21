import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  MAX_PROMPT_CHARS,
  PROMPT_DEFINITIONS,
  buildPrompt,
  cleanOutput,
  configFilePath,
  createJobManager,
  emptyConfig,
  findPromptDefinition,
  isPromptCustom,
  normalizeConfig,
  promptView,
  readConfigFile,
  removePromptOverride,
  resolvePromptText,
  validatePromptText,
  writeConfigFile,
} from '../index.js';

const optimize = findPromptDefinition('optimize');

test('未配置：运行时回退到内置默认提示词', () => {
  const config = emptyConfig();
  assert.equal(resolvePromptText(optimize, config), optimize.defaultText);
  assert.equal(isPromptCustom(optimize, config), false);

  const [view] = promptView(config);
  assert.equal(view.text, optimize.defaultText);
  assert.equal(view.defaultText, optimize.defaultText);
  assert.equal(view.isCustom, false);
});

test('已配置：运行时优先使用用户正文，视图标记为自定义', () => {
  const custom = '请把下面的需求改写成三条验收标准。\n\n{{user_input}}';
  const config = normalizeConfig({ version: 1, prompts: { optimize: { text: custom } } });

  assert.equal(resolvePromptText(optimize, config), custom);
  assert.equal(isPromptCustom(optimize, config), true);

  const [view] = promptView(config);
  assert.equal(view.text, custom);
  assert.equal(view.isCustom, true);
  assert.equal(view.defaultText, optimize.defaultText, '默认值不因配置而改变');
});

test('恢复默认：删除覆盖后回到内置正文，且不修改原对象', () => {
  const custom = '自定义提示词';
  const config = normalizeConfig({ prompts: { optimize: { text: custom } } });

  const restored = removePromptOverride(config, 'optimize');
  assert.equal(resolvePromptText(optimize, restored), optimize.defaultText);
  assert.equal(isPromptCustom(optimize, restored), false);
  assert.equal(promptView(restored)[0].isCustom, false);

  // 入参保持不变，说明恢复默认是纯函数操作
  assert.equal(resolvePromptText(optimize, config), custom);
});

test('校验：空正文、超长、未知标识都会拒绝，边界值 2000 通过', () => {
  assert.equal(validatePromptText('optimize', '   ').code, 'empty');
  assert.equal(validatePromptText('optimize', undefined).code, 'invalid');
  assert.equal(validatePromptText('nope', 'x').code, 'unknown-id');
  assert.equal(validatePromptText('optimize', 'x'.repeat(MAX_PROMPT_CHARS + 1)).code, 'too-long');
  assert.deepEqual(validatePromptText('optimize', 'x'.repeat(MAX_PROMPT_CHARS)), { ok: true });
});

test('规范化：丢弃未知标识、空正文与超长正文，仅保留合法配置', () => {
  const config = normalizeConfig({
    version: 99,
    prompts: {
      optimize: { text: '保留我' },
      ghost: { text: '未知提示词' },
    },
  });
  assert.deepEqual(Object.keys(config.prompts), ['optimize']);
  assert.equal(config.version, 1);
  assert.equal(config.prompts.optimize.text, '保留我');

  const withEmpty = normalizeConfig({ prompts: { optimize: { text: '   ' } } });
  assert.deepEqual(withEmpty.prompts, {});
});

test('持久化：写入后读回一致，恢复默认写入后读回为内置值', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpo-test-'));
  const file = join(dir, 'prompts.json');
  try {
    const custom = '落盘的自定义提示词';
    await writeConfigFile(file, { prompts: { optimize: { text: custom } } });

    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(saved.prompts.optimize.text, custom);

    const loaded = await readConfigFile(file);
    assert.equal(resolvePromptText(optimize, loaded), custom);
    assert.equal(isPromptCustom(optimize, loaded), true);

    await writeConfigFile(file, removePromptOverride(loaded, 'optimize'));
    const afterReset = await readConfigFile(file);
    assert.equal(resolvePromptText(optimize, afterReset), optimize.defaultText);
    assert.equal(isPromptCustom(optimize, afterReset), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('持久化：文件缺失或损坏时回退到内置默认值', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpo-test-'));
  const missing = join(dir, 'missing.json');
  const broken = join(dir, 'broken.json');
  try {
    const absent = await readConfigFile(missing);
    assert.equal(resolvePromptText(optimize, absent), optimize.defaultText);

    await writeFile(broken, '{ not json', 'utf8');
    const corrupt = await readConfigFile(broken);
    assert.equal(resolvePromptText(optimize, corrupt), optimize.defaultText);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('模板替换：草稿里的 $& 等字符不会被当成替换模式', () => {
  const filled = buildPrompt('前缀\n{{user_input}}\n后缀', '$& $` $\'');
  assert.equal(filled, '前缀\n$& $` $\'\n后缀');
  assert.ok(filled.includes('$&'), '美元符号原样保留');
});

test('默认值：自然段式的 WorkBuddy 风格提示词，长度不超上限并保留占位符', () => {
  assert.equal(PROMPT_DEFINITIONS.length, 1, '当前插件只有一条交给模型的提示词');
  assert.ok(optimize.defaultText.includes('提示词编辑'));
  assert.ok(optimize.defaultText.includes('{{user_input}}'));
  assert.ok(optimize.defaultText.includes('【原始草稿】'));
  assert.ok(optimize.defaultText.includes('自然、连贯的一段话'));
  assert.ok(optimize.defaultText.includes('不要使用 Markdown 标题'));
  assert.ok(optimize.defaultText.includes('点名要用的工具必须保留'));
  assert.ok(optimize.defaultText.includes('【风格示例】'));
  assert.ok(optimize.defaultText.includes('brainstorm 插件'));
  assert.ok(optimize.defaultText.includes('《骑马与砍杀2》'));
  assert.ok(optimize.defaultText.length <= MAX_PROMPT_CHARS, '默认值必须能原样保存/显示');

  const filled = buildPrompt(optimize.defaultText, '把按钮改成蓝色');
  assert.ok(filled.includes('把按钮改成蓝色'));
  assert.equal(filled.includes('{{user_input}}'), false);
});

test('输出清理：剥掉整段围栏、开场标签与成对引号，保留正文内部代码块', () => {
  assert.equal(cleanOutput('```markdown\n## 目标\n内容\n```'), '## 目标\n内容');
  assert.equal(cleanOutput('优化后的提示词：\n## 目标\n内容'), '## 目标\n内容');
  assert.equal(cleanOutput('**Rewritten prompt**:\nDo it.'), 'Do it.');
  assert.equal(cleanOutput('“## 目标\n内容”'), '## 目标\n内容');
  const withInner = '## 示例\n```js\nconsole.log(1)\n```';
  assert.equal(cleanOutput(withInner), withInner, '正文内部代码块不能被破坏');
  assert.equal(cleanOutput('```text\n“提示词正文”\n```'), '提示词正文');
});

test('后台任务：启动后立即返回 taskId，轮询得到完成结果', async () => {
  let finish;
  const manager = createJobManager();
  const taskId = manager.start(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  assert.match(taskId, /^opt-/);
  assert.deepEqual(manager.snapshot(taskId), { ok: true, taskId, state: 'running' });
  await new Promise((resolve) => setImmediate(resolve));
  finish({ ok: true, text: '优化结果' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(manager.snapshot(taskId), {
    ok: true,
    taskId,
    state: 'done',
    text: '优化结果',
  });
});

test('后台任务：失败结果、多任务互不影响、未知任务与过期清理', async () => {
  let clock = 1000;
  const manager = createJobManager({ ttlMs: 100, now: () => clock });
  const okId = manager.start(() => Promise.resolve({ ok: true, text: 'A' }));
  const failId = manager.start(() => Promise.resolve({ ok: false, code: 'timeout', message: 'slow' }));
  const throwId = manager.start(() => Promise.reject(new Error('boom')));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(manager.snapshot(okId).text, 'A');
  assert.deepEqual(manager.snapshot(failId), {
    ok: true,
    taskId: failId,
    state: 'error',
    code: 'timeout',
    message: 'slow',
  });
  const thrown = manager.snapshot(throwId);
  assert.equal(thrown.state, 'error');
  assert.equal(thrown.code, 'llm-failed');
  assert.equal(thrown.message, 'boom');
  assert.equal(manager.snapshot('nope'), null);
  assert.notEqual(okId, failId);
  clock += 101;
  assert.equal(manager.snapshot(okId), null, '超过保留时间的结果会被清理');
});

test('配置文件默认落在 DSH home 下，且可通过环境变量覆盖', () => {
  const previous = process.env.DSH_HOME;
  try {
    process.env.DSH_HOME = 'C:\\dsh-home-test';
    assert.equal(configFilePath(), join('C:\\dsh-home-test', 'dsh-prompt-optimizer', 'prompts.json'));
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
  }
});
