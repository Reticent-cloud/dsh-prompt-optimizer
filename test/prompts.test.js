import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  MAX_PROMPT_CHARS,
  PROMPT_DEFINITIONS,
  buildPrompt,
  configFilePath,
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

test('默认值：仍是改动前的提示词正文，并保留 {{user_input}} 占位符', () => {
  assert.equal(PROMPT_DEFINITIONS.length, 1, '当前插件只有一条交给模型的提示词');
  assert.ok(optimize.defaultText.includes('你是提示词工程师'));
  assert.ok(optimize.defaultText.includes('{{user_input}}'));
  assert.ok(optimize.defaultText.includes('【原始需求】'));

  const filled = buildPrompt(optimize.defaultText, '把按钮改成蓝色');
  assert.ok(filled.includes('把按钮改成蓝色'));
  assert.equal(filled.includes('{{user_input}}'), false);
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
