#!/usr/bin/env node
/**
 * 生成 DSH 插件市场索引（format 1）。
 *
 * 用法：先在仓库里配置公开的 origin remote，然后在要发布的提交上运行：
 *   node scripts/make-index.mjs
 *
 * 生成 market/index.json 并复制市场图标 market/icon.svg。索引里的 Git 源固定到
 * 运行时的 HEAD 提交，所以请先提交代码、再运行本脚本、最后把 market/ 一起提交：
 * 索引文件本身不参与安装，指向的上一个提交才是真正被安装的内容。
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/** @param {...string} args @returns {string} */
function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

/** @param {string} remote @returns {string} https://host/owner/repo */
function httpsRepo(remote) {
  const ssh = /^git@([^:]+):(.+?)(?:\.git)?$/u.exec(remote);
  if (ssh !== null) return `https://${ssh[1]}/${ssh[2]}`;
  const https = /^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/u.exec(remote);
  if (https !== null) return `https://${https[1]}/${https[2]}`;
  throw new Error(`不支持的 remote 形式：${remote}（需要 https 或 git@host:owner/repo）`);
}

let remote;
try {
  remote = git('remote', 'get-url', 'origin');
} catch {
  console.error('还没有 origin remote。先创建公开空仓库，然后运行：');
  console.error('  git remote add origin https://github.com/<owner>/<repo>.git');
  process.exit(1);
}

const repo = httpsRepo(remote);
const commit = git('rev-parse', 'HEAD');
const publishTimestamp = Number(git('log', '-1', '--format=%ct'));
const author = git('config', 'user.name') || 'anonymous';
const dshRange = pkg.engines?.dsh;
const index = {
  format: 1,
  title: { en: 'Prompt optimizer plugins', zh: '提示词优化插件' },
  description: {
    en: 'Prompt optimizer for DeepSeek Harness: turns casual drafts into rigorous, executable prompts, with background tasks and editable templates.',
    zh: 'DeepSeek Harness 提示词优化插件：把口语化草稿改写成严谨、可执行的提示词，支持后台任务与自定义。',
  },
  metadata: {},
  plugins: [
    {
      name: pkg.name,
      title: { en: 'Prompt optimizer', zh: '提示词优化' },
      description: {
          en: 'A sparkle button at the composer bottom-right rewrites casual drafts into rigorous, clearly structured prompts that survive switching conversations, with an editable prompt template.',
          zh: '对话框右下角的星芒按钮，把口语化草稿改写成严谨、清晰、可验收的提示词；支持后台运行、切换会话自动恢复与自定义提示词。',
      },
      icon: 'icon.svg',
      author,
      homepage: repo,
      repository: { url: repo },
      metadata: { keywords: pkg.keywords ?? [], labels: [], sortKeys: {} },
      versions: [
        {
          version: pkg.version,
          publishTimestamp,
          source: { type: 'git', url: `${repo}.git`, commit },
          engines: dshRange === undefined ? {} : { dsh: dshRange },
        },
      ],
    },
  ],
};

mkdirSync(join(root, 'market'), { recursive: true });
writeFileSync(join(root, 'market', 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');
copyFileSync(join(root, 'icon.svg'), join(root, 'market', 'icon.svg'));

console.log(`wrote market/index.json for ${pkg.name}@${pkg.version}`);
console.log(`commit: ${commit}`);
console.log(`install: git+${repo}.git#${commit}`);
const githubPath = repo.replace(/^https:\/\/github\.com\//u, '');
if (githubPath !== repo) {
  console.log('stable index URLs (add one in Discover, after pushing market/):');
  console.log(`  https://cdn.jsdelivr.net/gh/${githubPath}@main/market/index.json`);
  console.log(`  https://raw.githubusercontent.com/${githubPath}/main/market/index.json`);
} else {
  console.log('把提交后的 market/ 目录作为静态站点托管，索引地址就是其中的 index.json。');
}
