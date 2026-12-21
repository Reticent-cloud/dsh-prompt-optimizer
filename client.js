/**
 * Browser half of dsh-prompt-optimizer.
 *
 * 两处 UI：
 *   1. composer 工具行最右侧（模型选择器之后、发送键之前）的星芒按钮；
 *   2. 「设置 → 提示词优化」页：编辑、保存、恢复默认提示词。
 *
 * 这个文件是浏览器端 bundle，必须保持「注册一个惰性 factory」的形态：
 * 不能有顶层 import/export，React 由 factory 的 require 从浏览器模块表取得。
 */
window.__ModuleLoader__.load({
  id: 'dsh-prompt-optimizer',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;

    const NS = 'dsh-prompt-optimizer';
    const API = '/dsh-prompt-optimizer';
    const ROUTE = `${API}/optimize`;
    const POLL_INTERVAL_MS = 600;
    const POLL_DEADLINE_MS = 75000;
    const DEFAULT_LIMIT = 2000;

    const EN = {
      'action.optimize': 'Optimize prompt',
      'action.busy': 'Optimizing…',
      'action.empty': 'Write something first, then optimize',
      'notice.done': 'Prompt optimized',
      'notice.discarded': 'Optimization finished, but the draft changed, so it was not replaced',
      'error.empty': 'Write something first, then optimize',
      'error.tooLong': 'Too long (max 8000 characters)',
      'error.noLlm': 'The model stream is unavailable',
      'error.noModel': 'No conversation model is available',
      'error.noText': 'The model returned nothing, please retry',
      'error.timeout': 'Optimization timed out, please retry',
      'error.network': 'Network error while optimizing, please retry',
      'error.taskExpired': 'Optimization task expired, please retry',
      'error.failed': 'Optimization failed',
      'settings.title': 'Prompt optimizer',
      'settings.intro':
        'Edit the instruction the sparkle button uses. Saving takes effect immediately; restore the default to go back to the built-in text.',
      'settings.custom': 'Custom',
      'settings.builtin': 'Built-in',
      'settings.save': 'Save',
      'settings.saving': 'Saving…',
      'settings.reset': 'Restore default',
      'settings.saved': 'Saved',
      'settings.resetDone': 'Restored the built-in default',
      'settings.saveFailed': 'Could not save the prompt',
      'settings.resetFailed': 'Could not restore the default',
      'settings.loadFailed': 'Could not load prompts',
      'settings.loading': 'Loading prompts…',
      'settings.tooLong': 'Prompt is too long (max 2000 characters)',
      'settings.hint':
        'Stored in <DSH_HOME>/dsh-prompt-optimizer/prompts.json. With no saved prompt the plugin uses the built-in default, so behavior stays the same as before.',
      'prompt.optimize.name': 'Prompt rewrite',
      'prompt.optimize.description':
        'Instruction used when the sparkle button rewrites your draft. {{user_input}} is replaced with the draft text.',
    };

    const ZH = {
      'action.optimize': '优化提示词',
      'action.busy': '正在优化…',
      'action.empty': '先输入内容，再优化提示词',
      'notice.done': '已替换为优化后的提示词',
      'notice.discarded': '优化已完成，但草稿已被修改，未覆盖当前内容',
      'error.empty': '先输入内容，再优化提示词',
      'error.tooLong': '内容太长（上限 8000 字），请分段优化',
      'error.noLlm': '模型的流式接口不可用',
      'error.noModel': '当前没有可用的对话模型',
      'error.noText': '模型没有返回内容，请重试',
      'error.timeout': '优化超时，请重试',
      'error.network': '优化过程中网络异常，请重试',
      'error.taskExpired': '优化任务已失效，请重试',
      'error.failed': '优化失败',
      'settings.title': '提示词优化',
      'settings.intro':
        '这里编辑星芒按钮使用的改写指令。保存后立即生效；恢复默认即可回到内置正文。',
      'settings.custom': '自定义',
      'settings.builtin': '内置',
      'settings.save': '保存',
      'settings.saving': '保存中…',
      'settings.reset': '恢复默认',
      'settings.saved': '已保存',
      'settings.resetDone': '已恢复内置默认值',
      'settings.saveFailed': '保存失败',
      'settings.resetFailed': '恢复默认失败',
      'settings.loadFailed': '读取提示词失败',
      'settings.loading': '正在读取提示词…',
      'settings.tooLong': '提示词太长（上限 2000 字）',
      'settings.hint':
        '配置保存在 <DSH_HOME>/dsh-prompt-optimizer/prompts.json。没有保存过自定义内容时使用内置默认值，行为与改动前一致。',
      'prompt.optimize.name': '提示词优化',
      'prompt.optimize.description':
        '点击星芒按钮改写草稿时使用的指令；{{user_input}} 会替换为草稿原文。',
    };

    const ERROR_KEYS = {
      empty: 'error.empty',
      'too-long': 'error.tooLong',
      'no-llm': 'error.noLlm',
      'no-model': 'error.noModel',
      'no-text': 'error.noText',
      timeout: 'error.timeout',
      network: 'error.network',
      'task-not-found': 'error.taskExpired',
    };

    const CSS = [
      '.dpo{position:relative;display:inline-flex;align-items:center;flex:none}',
      '.dpo__button{corner-shape:round;box-sizing:border-box;width:32px;height:32px;padding:0;border:0;outline:0;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;display:grid;place-items:center;transition:color .15s ease-out}',
      '@media (hover:hover){.dpo__button:hover:not(:disabled){background:transparent;color:var(--dsw-alias-label-primary)}}',
      '.dpo__button:active:not(:disabled){background:transparent}',
      '.dpo__button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dpo__button:disabled{color:var(--dsw-alias-label-secondary);opacity:.4;cursor:default}',
      '.dpo__button[aria-busy="true"]:disabled{opacity:1;cursor:progress;color:var(--dsw-alias-brand-primary)}',
      '.dpo__spinner{box-sizing:border-box;width:14px;height:14px;border:1.6px solid currentColor;border-right-color:transparent;border-radius:50%;animation:dpo-spin .8s linear infinite}',
      '@media (prefers-reduced-motion:reduce){.dpo__spinner{animation-duration:2.4s}}',
      '@keyframes dpo-spin{to{transform:rotate(360deg)}}',
      '.dpo__notice{position:absolute;right:0;bottom:calc(100% + 8px);z-index:30;box-sizing:border-box;width:max-content;max-width:260px;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-overlay);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;text-align:left;white-space:normal;pointer-events:none}',
      '.dpo__notice--error{color:var(--dsw-alias-state-error-primary)}',
      '.dpo-settings{display:flex;flex-direction:column;gap:12px;min-width:0;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.dpo-settings__title{margin:0;font-size:16px;font-weight:500;line-height:24px}',
      '.dpo-settings__intro{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dpo-settings__card{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px}',
      '.dpo-settings__head{display:flex;align-items:center;gap:8px;min-width:0}',
      '.dpo-settings__name{font-size:13px;font-weight:500;min-width:0;overflow-wrap:anywhere}',
      '.dpo-settings__badge{margin-left:auto;flex:none;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px}',
      '.dpo-settings__badge--custom{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}',
      '.dpo-settings__desc{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
      '.dpo-settings__area{box-sizing:border-box;width:100%;min-height:180px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;resize:vertical;outline:none}',
      '.dpo-settings__area:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.dpo-settings__row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dpo-settings__count{margin-left:auto;flex:none;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;font-size:12px}',
      '.dpo-settings__count--over{color:var(--dsw-alias-state-error-primary)}',
      '.dpo-settings__btn{height:28px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer}',
      '.dpo-settings__btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary)}',
      '.dpo-settings__btn:disabled{opacity:.45;cursor:default}',
      '.dpo-settings__btn--primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}',
      '.dpo-settings__msg{margin:0;font-size:12px;line-height:18px}',
      '.dpo-settings__msg--error{color:var(--dsw-alias-state-error-primary)}',
      '.dpo-settings__msg--ok{color:var(--dsw-alias-state-success-primary,var(--dsw-alias-brand-primary))}',
      '.dpo-settings__hint{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
    ].join('');

    /** 四角星 + 两颗小星，和输入框里的「魔法」按钮同一视觉语言。 */
    function SparkleIcon() {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: 20,
          height: 20,
          'aria-hidden': true,
          focusable: false,
        },
        h('path', {
          d: 'M7.9 1.6c.3 0 .56.19.65.47l.95 3.11a.6.6 0 0 0 .4.4l3.12.95a.68.68 0 0 1 0 1.3l-3.11.95a.6.6 0 0 0-.4.4l-.96 3.12a.68.68 0 0 1-1.3 0l-.95-3.11a.6.6 0 0 0-.4-.4L2.79 7.84a.68.68 0 0 1 0-1.3l3.11-.96a.6.6 0 0 0 .4-.4l.95-3.11a.68.68 0 0 1 .65-.47Z',
          fill: 'currentColor',
        }),
        h('path', {
          d: 'M12.5 10.4c.17 0 .32.11.37.27l.5 1.63 1.62.5a.39.39 0 0 1 0 .74l-1.62.5-.5 1.62a.39.39 0 0 1-.74 0l-.5-1.62-1.63-.5a.39.39 0 0 1 0-.74l1.63-.5.5-1.63a.39.39 0 0 1 .37-.27Z',
          fill: 'currentColor',
          fillOpacity: 0.75,
        }),
      );
    }

    /**
     * 每个会话最近一次优化任务。任务轮询放在模块级而不是组件 effect 里，
     * 所以切换会话、输入框卸载时既不会中止宿主任务，也不会丢掉结果；切回来会自动恢复。
     */
    const sessionJobs = new Map();

    function notifyJob(job) {
      job.listeners.forEach((listener) => {
        try {
          listener();
        } catch (error) {
          console.warn('dsh-prompt-optimizer: job listener failed', error);
        }
      });
    }

    function sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function failureMessage(t, data) {
      const key = data?.code === undefined ? undefined : ERROR_KEYS[data.code];
      const translated = key === undefined ? key : t(key);
      if (translated !== undefined && translated !== key) return translated;
      return typeof data?.message === 'string' && data.message !== ''
        ? data.message
        : t('error.failed');
    }

    async function pumpJob(job) {
      const deadline = Date.now() + POLL_DEADLINE_MS;
      try {
        const started = await fetch(ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: job.text, background: true }),
        });
        const data = await started.json().catch(() => null);
        if (!started.ok || data?.ok !== true || typeof data.taskId !== 'string') {
          job.state = 'error';
          job.code = data?.code;
          job.message = data?.message || `HTTP ${started.status}`;
          notifyJob(job);
          return;
        }
        job.taskId = data.taskId;
        while (job.state === 'running') {
          if (Date.now() > deadline) {
            job.state = 'error';
            job.code = 'timeout';
            notifyJob(job);
            return;
          }
          await sleep(POLL_INTERVAL_MS);
          if (job.state !== 'running') return;
          const response = await fetch(
            `${ROUTE}/status?taskId=${encodeURIComponent(job.taskId)}`,
          );
          const status = await response.json().catch(() => null);
          if (!response.ok || status?.ok !== true) {
            job.state = 'error';
            job.code = status?.code;
            job.message = status?.message || `HTTP ${response.status}`;
            notifyJob(job);
            return;
          }
          if (status.state === 'running') continue;
          if (status.state === 'done' && typeof status.text === 'string' && status.text.trim() !== '') {
            job.state = 'done';
            job.result = status.text;
            notifyJob(job);
            return;
          }
          job.state = 'error';
          job.code = status.code ?? (status.state === 'done' ? 'no-text' : undefined);
          job.message = status.message;
          notifyJob(job);
          return;
        }
      } catch (error) {
        if (job.state === 'running') {
          job.state = 'error';
          job.code = 'network';
          job.message = error instanceof Error ? error.message : String(error);
          notifyJob(job);
        }
      }
    }

    function OptimizeButton(props) {
      const { t, useInput, inputActions, sessionId } = props;
      const draft = useInput((state) => state.draft);
      const sid = typeof sessionId === 'string' && sessionId !== '' ? sessionId : '__default__';
      const [notice, setNotice] = useState(null);
      const [, setTick] = useState(0);
      const alive = useRef(true);
      const draftRef = useRef(draft);
      draftRef.current = draft;
      const actionsRef = useRef(inputActions);
      actionsRef.current = inputActions;
      const noticeTimer = useRef(null);
      const rerender = useCallback(() => setTick((value) => value + 1), []);

      const job = sessionJobs.get(sid);
      const pending = job !== undefined && job.state === 'running';

      const flash = useCallback((next) => {
        setNotice(next);
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
        noticeTimer.current = setTimeout(() => {
          if (alive.current) setNotice(null);
        }, next.kind === 'error' ? 5000 : 2200);
      }, []);

      useEffect(() => {
        alive.current = true;
        const current = sessionJobs.get(sid);
        if (current !== undefined) current.listeners.add(rerender);
        return () => {
          alive.current = false;
          if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
          const record = sessionJobs.get(sid);
          if (record !== undefined) record.listeners.delete(rerender);
        };
      }, [sid, rerender]);

      // 任务有结果（或切回该会话时发现已结束）就落到输入框；草稿已被改动则绝不覆盖。
      useEffect(() => {
        const record = sessionJobs.get(sid);
        if (record === undefined) return;
        if (record.state === 'done' && !record.applied) {
          record.applied = true;
          if (draftRef.current === record.sourceDraft) {
            actionsRef.current.setDraft(record.result);
            flash({ kind: 'ok', text: t('notice.done') });
          } else {
            flash({ kind: 'error', text: t('notice.discarded') });
          }
        } else if (record.state === 'error' && !record.reported) {
          record.reported = true;
          flash({ kind: 'error', text: failureMessage(t, record) });
        }
      });

      const run = useCallback(() => {
        const raw = typeof draft === 'string' ? draft : '';
        const text = raw.trim();
        if (text === '') return;
        const existing = sessionJobs.get(sid);
        if (existing !== undefined && existing.state === 'running') return;
        setNotice(null);
        const record = {
          sessionId: sid,
          text,
          sourceDraft: raw,
          state: 'running',
          result: '',
          code: undefined,
          message: undefined,
          applied: false,
          reported: false,
          taskId: '',
          listeners: new Set([rerender]),
        };
        sessionJobs.set(sid, record);
        rerender();
        void pumpJob(record);
      }, [draft, rerender, sid]);

      const empty = typeof draft !== 'string' || draft.trim() === '';
      const label = pending ? t('action.busy') : empty ? t('action.empty') : t('action.optimize');

      return h(
        'div',
        { className: 'dpo', 'data-dsh-prompt-optimizer': '' },
        notice === null
          ? null
          : h(
              'div',
              {
                className:
                  notice.kind === 'error' ? 'dpo__notice dpo__notice--error' : 'dpo__notice',
                role: 'status',
              },
              notice.text,
            ),
        h(
          'button',
          {
            type: 'button',
            className: 'dpo__button',
            'aria-label': label,
            'aria-busy': pending ? 'true' : undefined,
            title: label,
            disabled: pending || empty,
            onMouseDown: (event) => event.preventDefault(),
            onClick: run,
          },
          pending ? h('span', { className: 'dpo__spinner', 'aria-hidden': true }) : h(SparkleIcon),
        ),
      );
    }

    async function requestJson(path, options = {}) {
      const response = await fetch(API + path, {
        headers: { 'content-type': 'application/json' },
        ...options,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.ok !== true) {
        throw new Error(data?.message || `HTTP ${response.status}`);
      }
      return data;
    }

    function promptName(t, prompt) {
      const key = `prompt.${prompt.id}.name`;
      const value = t(key);
      return value === key ? prompt.name : value;
    }

    function promptDescription(t, prompt) {
      const key = `prompt.${prompt.id}.description`;
      const value = t(key);
      return value === key ? prompt.description : value;
    }

    function SettingsPage(props) {
      const { t } = props;
      const [prompts, setPrompts] = useState(null);
      const [drafts, setDrafts] = useState({});
      const [limit, setLimit] = useState(DEFAULT_LIMIT);
      const [busyId, setBusyId] = useState('');
      const [notice, setNotice] = useState(null);
      const [loadError, setLoadError] = useState('');
      const alive = useRef(true);
      const noticeTimer = useRef(null);

      useEffect(() => {
        alive.current = true;
        return () => {
          alive.current = false;
          if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
        };
      }, []);

      const flash = useCallback((kind, text) => {
        setNotice({ kind, text });
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
        noticeTimer.current = setTimeout(() => {
          if (alive.current) setNotice(null);
        }, kind === 'error' ? 6000 : 2500);
      }, []);

      const adopt = useCallback((data) => {
        const next = Array.isArray(data.prompts) ? data.prompts : [];
        setPrompts(next);
        setLimit(typeof data.maxChars === 'number' ? data.maxChars : DEFAULT_LIMIT);
        setDrafts(Object.fromEntries(next.map((prompt) => [prompt.id, prompt.text])));
      }, []);

      useEffect(() => {
        let cancelled = false;
        (async () => {
          try {
            const data = await requestJson('/prompts');
            if (!cancelled) adopt(data);
          } catch (error) {
            if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
          }
        })();
        return () => {
          cancelled = true;
        };
      }, [adopt]);

      const save = useCallback(
        async (prompt) => {
          const text = drafts[prompt.id] ?? '';
          if (busyId !== '' || text.trim() === '' || text.length > limit) return;
          setBusyId(prompt.id);
          try {
            const data = await requestJson('/prompts/save', {
              method: 'POST',
              body: JSON.stringify({ id: prompt.id, text }),
            });
            if (!alive.current) return;
            adopt(data);
            flash('ok', t('settings.saved'));
          } catch (error) {
            if (alive.current) flash('error', error.message || t('settings.saveFailed'));
          } finally {
            if (alive.current) setBusyId('');
          }
        },
        [adopt, busyId, drafts, flash, limit, t],
      );

      const reset = useCallback(
        async (prompt) => {
          if (busyId !== '') return;
          setBusyId(prompt.id);
          try {
            const data = await requestJson('/prompts/reset', {
              method: 'POST',
              body: JSON.stringify({ id: prompt.id }),
            });
            if (!alive.current) return;
            adopt(data);
            flash('ok', t('settings.resetDone'));
          } catch (error) {
            if (alive.current) flash('error', error.message || t('settings.resetFailed'));
          } finally {
            if (alive.current) setBusyId('');
          }
        },
        [adopt, busyId, flash, t],
      );

      if (loadError !== '') {
        return h(
          'section',
          { className: 'dpo-settings' },
          h('h2', { className: 'dpo-settings__title' }, t('settings.title')),
          h('p', { className: 'dpo-settings__msg dpo-settings__msg--error' }, t('settings.loadFailed')),
          h('p', { className: 'dpo-settings__hint' }, loadError),
        );
      }

      if (prompts === null) {
        return h(
          'section',
          { className: 'dpo-settings' },
          h('p', { className: 'dpo-settings__hint' }, t('settings.loading')),
        );
      }

      return h(
        'section',
        { className: 'dpo-settings' },
        h('h2', { className: 'dpo-settings__title' }, t('settings.title')),
        h('p', { className: 'dpo-settings__intro' }, t('settings.intro')),
        ...prompts.map((prompt) => {
          const draft = drafts[prompt.id] ?? '';
          const dirty = draft !== prompt.text;
          const tooLong = draft.length > limit;
          const canSave = busyId === '' && dirty && draft.trim() !== '' && !tooLong;
          return h(
            'div',
            { key: prompt.id, className: 'dpo-settings__card', 'data-prompt-id': prompt.id },
            h(
              'div',
              { className: 'dpo-settings__head' },
              h('span', { className: 'dpo-settings__name' }, promptName(t, prompt)),
              h(
                'span',
                {
                  className: `dpo-settings__badge${prompt.isCustom ? ' dpo-settings__badge--custom' : ''}`,
                },
                prompt.isCustom ? t('settings.custom') : t('settings.builtin'),
              ),
            ),
            h('p', { className: 'dpo-settings__desc' }, promptDescription(t, prompt)),
            h('textarea', {
              className: 'dpo-settings__area',
              value: draft,
              rows: 10,
              spellCheck: false,
              'aria-label': promptName(t, prompt),
              onChange: (event) =>
                setDrafts((prev) => ({ ...prev, [prompt.id]: event.target.value })),
            }),
            h(
              'div',
              { className: 'dpo-settings__row' },
              h(
                'span',
                {
                  className: `dpo-settings__count${tooLong ? ' dpo-settings__count--over' : ''}`,
                },
                `${draft.length}/${limit}`,
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dpo-settings__btn',
                  disabled: busyId === prompt.id || !prompt.isCustom,
                  onClick: () => reset(prompt),
                },
                t('settings.reset'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dpo-settings__btn dpo-settings__btn--primary',
                  disabled: !canSave || busyId === prompt.id,
                  onClick: () => save(prompt),
                },
                busyId === prompt.id ? t('settings.saving') : t('settings.save'),
              ),
            ),
            tooLong
              ? h(
                  'p',
                  { className: 'dpo-settings__msg dpo-settings__msg--error' },
                  t('settings.tooLong'),
                )
              : null,
          );
        }),
        notice === null
          ? null
          : h(
              'p',
              {
                className: `dpo-settings__msg dpo-settings__msg--${notice.kind}`,
                role: 'status',
              },
              notice.text,
            ),
        h('p', { className: 'dpo-settings__hint' }, t('settings.hint')),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          // 同一页面里 HMR 会重新 apply；先清掉上一代样式标签，避免叠加。
          for (const stale of document.querySelectorAll('style[data-dsh-prompt-optimizer]')) {
            stale.remove();
          }
          const style = document.createElement('style');
          style.dataset.dshPromptOptimizer = '';
          style.textContent = CSS;
          document.head.appendChild(style);
          return () => style.remove();
        }, 'dsh-prompt-optimizer: styles');

        ctx.effect(
          () => ctx.locale.register(NS, { en: EN, zh: ZH }),
          'dsh-prompt-optimizer: dictionaries',
        );

        const t = ctx.locale.bind(NS);

        ctx.slots.inject('conversation.input.activity', () => {
          try {
            return ctx.slots.register(
              { name: 'conversation.input.activity', locale: NS },
              OptimizeButton,
            );
          } catch (error) {
            console.warn('dsh-prompt-optimizer: activity seat unavailable', error);
            return () => {};
          }
        });

        ctx.slots.inject('settings.section', function* () {
          yield ctx.slots.register(
            {
              name: 'settings.section',
              id: 'prompt-optimizer',
              order: 40,
              label: () => t('settings.title'),
              locale: NS,
            },
            SettingsPage,
          );
        });
      },
    };
  },
});
