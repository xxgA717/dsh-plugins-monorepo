/**
 * dsh-workspace-model-defaults — browser half.
 *
 * Registers one Settings section. The host owns validation and persistence;
 * this module only renders the live workspace and model catalogs and submits
 * explicit choices to the same-origin endpoint.
 */
window.__ModuleLoader__.load({
  id: 'dsh-workspace-model-defaults',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const ROUTE = '/dsh-workspace-model-defaults'
    const SECTION = 'workspace-model-defaults'
    const INHERIT = '__inherit__'
    const UNAVAILABLE = '__unavailable__'
    const GLOBAL_ID = '__global__'
    const OFF_HIDDEN_PROVIDERS = new Set(['deepseek-account', 'deepseek-official'])

    const COPY = {
      zh: {
        nav: '工作区模型',
        title: '工作区默认模型',
        intro: '在这里调整全局默认，并为不同工作区设置新会话的默认模型和推理等级。保存后只影响之后新建的顶层会话，已有会话保持不变。',
        refresh: '刷新',
        refreshing: '刷新中…',
        global: '全局默认',
        globalTitle: '全局默认模型与推理等级',
        globalLine: '当前全局默认',
        globalHint: '未单独设置的工作区都跟随此默认值。',
        globalFoot: '采用继承的工作区会自动跟随这里的修改。',
        globalSaved: route => `已保存全局默认：${route}。之后新建的继承会话将使用此设置。`,
        unavailableGlobalModel: '已保存的全局默认模型当前不可用，请重新选择。',
        inherit: '继承全局默认',
        inheritEffort: '继承全局设置',
        unavailableModel: '已保存的模型当前不可用，请重新选择或恢复继承。',
        unavailableEffort: '已保存的推理等级当前不可用，请重新选择或恢复继承。',
        noEffort: '无需设置',
        followDefault: '跟随模型默认',
        model: '默认模型',
        effort: '推理等级',
        custom: '已自定义',
        inherited: '跟随全局',
        willUse: '新会话将使用',
        fallback: '已保存的设置暂不可用，将回退到全局默认。',
        loading: '正在读取工作区与模型目录…',
        emptyTitle: '还没有工作区',
        emptyBody: '先在侧栏添加一个工作区，再回来为它选择默认模型。',
        retry: '重试',
        save: '保存中…',
        savedFor: name => `已保存「${name}」的默认设置，新建会话时生效。`,
        savedInherit: name => `已保存：「${name}」恢复为继承全局默认。`,
        failed: '保存失败',
        partialTitle: '部分模型提供方暂时不可用',
        partialHint: '已有设置会保留；若引用的模型不可用，新会话会回退到全局默认。',
        noModels: '模型目录为空，请先添加可用的模型提供方。',
        effortShort: '推理',
        defaultEffort: '默认',
        network: '连接不到 DSH 设置服务，请确认插件已启用。',
        invalidResponse: '设置服务返回了无法识别的响应。',
        reset: '恢复继承',
      },
      en: {
        nav: 'Workspace models',
        title: 'Workspace default models',
        intro: 'Adjust the global default here, and choose a default model and reasoning effort for new sessions in each workspace. Changes apply to top-level sessions created afterwards; existing sessions stay as they are.',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        global: 'Global default',
        globalTitle: 'Global default model and reasoning effort',
        globalLine: 'Current global default',
        globalHint: 'Workspaces without their own selection follow this default.',
        globalFoot: 'Inheriting workspaces update automatically when you change it.',
        globalSaved: route => `Saved the global default: ${route}. New inheriting sessions will use it.`,
        unavailableGlobalModel: 'The saved global default model is unavailable. Choose another model.',
        inherit: 'Inherit global default',
        inheritEffort: 'Inherit global setting',
        unavailableModel: 'The saved model is unavailable. Choose another model or inherit the global default.',
        unavailableEffort: 'The saved reasoning effort is unavailable. Choose another effort or inherit the model default.',
        noEffort: 'Not applicable',
        followDefault: 'Follow model default',
        model: 'Default model',
        effort: 'Reasoning effort',
        custom: 'Custom',
        inherited: 'Inherits global',
        willUse: 'New sessions will use',
        fallback: 'The saved selection is unavailable and falls back to the global default.',
        loading: 'Loading workspaces and model catalog…',
        emptyTitle: 'No workspaces yet',
        emptyBody: 'Add a workspace in the sidebar, then come back to choose its default model.',
        retry: 'Try again',
        save: 'Saving…',
        savedFor: name => `Saved the default for “${name}”. It applies to new sessions.`,
        savedInherit: name => `Saved: “${name}” now inherits the global default.`,
        failed: 'Could not save',
        partialTitle: 'Some model providers are temporarily unavailable',
        partialHint: 'Saved overrides are kept; a session falls back to the global default when its saved model is unavailable.',
        noModels: 'The model catalog is empty. Add a working model provider first.',
        effortShort: 'Reasoning',
        defaultEffort: 'Default',
        network: 'Could not reach the DSH settings service. Check that the plugin is enabled.',
        invalidResponse: 'The settings service returned an unrecognized response.',
        reset: 'Inherit global',
      },
    }

    function copyForDocument() {
      const lang = document.documentElement.lang || (navigator.languages && navigator.languages[0]) || 'zh'
      return String(lang).toLowerCase().startsWith('en') ? COPY.en : COPY.zh
    }

    const CSS = `
.dsh-wsd-section {
  display: flex; flex-direction: column; gap: 18px; max-width: 720px; min-width: 0;
  color: var(--dsw-alias-label-primary, #1f2329);
}
.dsh-wsd-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.dsh-wsd-heading { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsh-wsd-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; color: var(--dsw-alias-label-primary, #1f2329); }
.dsh-wsd-intro { margin: 0; font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-tertiary, #737a87); }
.dsh-wsd-button {
  box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 32px; padding: 0 12px; flex: none; border-radius: var(--dsw-radius-md, 9px);
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(128,128,128,.32));
  background: transparent; color: var(--dsw-alias-label-primary, #1f2329);
  font: inherit; font-size: 13px; line-height: 18px; cursor: pointer;
  transition: background-color .15s ease, border-color .15s ease;
}
.dsh-wsd-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.09)); }
.dsh-wsd-button:disabled { opacity: .52; cursor: default; }
.dsh-wsd-button:focus-visible, .dsh-wsd-select:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary, #4d6bfe); outline-offset: 2px; }
.dsh-wsd-global {
  display: flex; flex-direction: column; gap: 14px; padding: 14px 16px;
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 30%, var(--dsw-alias-settings-card-stroke, rgba(128,128,128,.24)));
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 5%, var(--dsw-alias-settings-card-fill, rgba(128,128,128,.045)));
  border-radius: var(--dsw-radius-xl, 16px);
}
.dsh-wsd-global-head { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
.dsh-wsd-global-icon {
  display: inline-flex; align-items: center; justify-content: center; flex: none; width: 34px; height: 34px;
  border-radius: 10px; color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 11%, transparent);
}
.dsh-wsd-global-copy { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.dsh-wsd-global-title { margin: 0; font-size: 14px; line-height: 22px; font-weight: 500; color: var(--dsw-alias-label-primary, #1f2329); }
.dsh-wsd-global-hint { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary, #737a87); }
.dsh-wsd-notice {
  display: flex; align-items: flex-start; gap: 8px; padding: 9px 12px; border-radius: var(--dsw-radius-md, 10px);
  font-size: 13px; line-height: 20px; overflow-wrap: anywhere;
}
.dsh-wsd-notice svg { flex: none; margin-top: 2px; }
.dsh-wsd-notice.success { color: var(--dsw-alias-state-success-primary, #16805a); background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #16805a) 9%, transparent); }
.dsh-wsd-notice.error { color: var(--dsw-alias-state-error-primary, #c53a3a); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #c53a3a) 9%, transparent); }
.dsh-wsd-notice.warn { color: var(--dsw-alias-state-warn-label, #9a6416); background: color-mix(in srgb, var(--dsw-alias-state-warn-label, #9a6416) 9%, transparent); }
.dsh-wsd-notice.info { color: var(--dsw-alias-label-tertiary, #737a87); background: transparent; padding-top: 0; padding-bottom: 0; }
.dsh-wsd-list { list-style: none; display: flex; flex-direction: column; gap: 12px; margin: 0; padding: 0; }
.dsh-wsd-card {
  display: flex; flex-direction: column; gap: 14px; padding: 14px 16px;
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, rgba(128,128,128,.24));
  background: var(--dsw-alias-settings-card-fill, rgba(128,128,128,.045));
  border-radius: var(--dsw-radius-xl, 16px); transition: border-color .15s ease;
}
.dsh-wsd-card.custom { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 28%, var(--dsw-alias-settings-card-stroke, rgba(128,128,128,.24))); }
.dsh-wsd-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; min-width: 0; }
.dsh-wsd-identity { display: flex; align-items: flex-start; gap: 10px; min-width: 0; flex: 1 1 auto; }
.dsh-wsd-folder {
  display: inline-flex; align-items: center; justify-content: center; flex: none; width: 34px; height: 34px;
  border-radius: 10px; color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 10%, transparent);
}
.dsh-wsd-names { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.dsh-wsd-name { margin: 0; font-size: 14px; line-height: 22px; font-weight: 500; color: var(--dsw-alias-label-primary, #1f2329); overflow-wrap: anywhere; }
.dsh-wsd-path { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary, #737a87); }
.dsh-wsd-badge {
  flex: none; display: inline-flex; align-items: center; height: 20px; padding: 0 8px; margin-top: 1px;
  border-radius: 999px; font-size: 11px; line-height: 18px; white-space: nowrap;
  color: var(--dsw-alias-label-tertiary, #737a87); background: rgba(128,128,128,.09);
}
.dsh-wsd-badge.custom {
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 11%, transparent);
}
.dsh-wsd-controls { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 10px 12px; }
.dsh-wsd-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.dsh-wsd-label { font-size: 12px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary, #555d6b); }
.dsh-wsd-select {
  box-sizing: border-box; width: 100%; min-width: 0; height: 36px; padding: 0 8px;
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(128,128,128,.32));
  border-radius: var(--dsw-radius-md, 9px);
  background-color: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, #1f2329);
  font: inherit; font-size: 13px; line-height: 20px; text-overflow: ellipsis; cursor: pointer;
  transition: border-color .15s ease;
}
.dsh-wsd-select:hover:not(:disabled) { border-color: var(--dsw-alias-border-l4, var(--dsw-alias-border-l3, rgba(128,128,128,.45))); }
.dsh-wsd-select:disabled { opacity: .62; cursor: default; }
.dsh-wsd-select option, .dsh-wsd-select optgroup { color: var(--dsw-alias-label-primary, #1f2329); background-color: var(--dsw-alias-bg-layer-1, Canvas); }
.dsh-wsd-foot { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 7px; min-height: 18px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary, #737a87); }
.dsh-wsd-foot strong { margin-left: 3px; font-weight: 500; color: var(--dsw-alias-label-secondary, #555d6b); overflow-wrap: anywhere; }
.dsh-wsd-dot { width: 5px; height: 5px; border-radius: 50%; flex: none; background: var(--dsw-alias-label-tertiary, #737a87); opacity: .7; }
.dsh-wsd-dot.custom { background: var(--dsw-alias-state-business-primary, #4d6bfe); opacity: 1; }
.dsh-wsd-foot.warning { color: var(--dsw-alias-state-warn-label, #9a6416); }
.dsh-wsd-foot.warning strong { color: inherit; font-weight: 400; }
.dsh-wsd-saving { display: inline-flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-secondary, #555d6b); }
.dsh-wsd-spinner {
  display: inline-block; width: 11px; height: 11px; box-sizing: border-box; border-radius: 50%;
  border: 1.5px solid currentColor; border-right-color: transparent; animation: dsh-wsd-spin .75s linear infinite;
}
.dsh-wsd-empty {
  display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 30px 16px; text-align: center;
  border: 0.5px dashed var(--dsw-alias-border-l3, rgba(128,128,128,.32)); border-radius: var(--dsw-radius-xl, 16px);
  color: var(--dsw-alias-label-tertiary, #737a87); font-size: 13px; line-height: 20px;
}
.dsh-wsd-empty-icon { color: var(--dsw-alias-label-tertiary, #737a87); opacity: .75; margin-bottom: 2px; }
.dsh-wsd-empty strong { font-size: 14px; font-weight: 500; color: var(--dsw-alias-label-secondary, #555d6b); }
.dsh-wsd-state { display: flex; align-items: center; gap: 8px; padding: 18px 2px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-tertiary, #737a87); }
.dsh-wsd-state.error { color: var(--dsw-alias-state-error-primary, #c53a3a); flex-wrap: wrap; }
@keyframes dsh-wsd-spin { to { transform: rotate(360deg); } }
@media (max-width: 520px) { .dsh-wsd-controls { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: reduce) { .dsh-wsd-spinner { animation-duration: 1.8s; } .dsh-wsd-button, .dsh-wsd-card, .dsh-wsd-select { transition: none; } }
`

    function Icon({ name, size = 15 }) {
      const common = {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }
      if (name === 'folder') {
        return h('svg', common, h('path', { d: 'M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2h6a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19H6a2.5 2.5 0 0 1-2.5-2.5z' }))
      }
      if (name === 'spark') {
        return h('svg', common, h('path', { d: 'M12 3.5l1.75 4.75L18.5 10l-4.75 1.75L12 16.5l-1.75-4.75L5.5 10l4.75-1.75z' }), h('path', { d: 'M18.5 16v3M17 17.5h3' }))
      }
      if (name === 'check') {
        return h('svg', common, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M8.2 12.2l2.5 2.5 5.1-5.3' }))
      }
      if (name === 'alert') {
        return h('svg', common, h('path', { d: 'M10.3 4.6L2.9 17.2a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.6a2 2 0 0 0-3.4 0z' }), h('path', { d: 'M12 9v4.5M12 16.8v.1' }))
      }
      if (name === 'refresh') {
        return h('svg', common, h('path', { d: 'M20 7v5h-5M4 17v-5h5' }), h('path', { d: 'M6.1 8.3A7 7 0 0 1 18.6 9M17.9 15.7A7 7 0 0 1 5.4 15' }))
      }
      return h('svg', common, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 11v5M12 7.8v.1' }))
    }

    function WorkspaceIcon() {
      return h(Icon, { name: 'folder', size: 18 })
    }

    async function requestJson(path, init) {
      let response
      try {
        response = await fetch(`${ROUTE}${path}`, {
          cache: 'no-store',
          ...init,
          headers: { accept: 'application/json', ...(init && init.headers ? init.headers : {}) },
        })
      } catch (cause) {
        const error = new Error(copyForDocument().network)
        error.code = 'NETWORK_ERROR'
        error.cause = cause
        throw error
      }
      let payload
      try {
        payload = await response.json()
      } catch (cause) {
        const error = new Error(`${copyForDocument().invalidResponse} (HTTP ${response.status})`)
        error.code = 'BAD_RESPONSE'
        error.cause = cause
        throw error
      }
      if (!response.ok) {
        const error = new Error(payload && typeof payload.message === 'string' ? payload.message : `HTTP ${response.status}`)
        error.code = payload && payload.code
        error.status = response.status
        throw error
      }
      if (payload === null || typeof payload !== 'object'
        || !Array.isArray(payload.workspaces) || !Array.isArray(payload.catalog?.groups)
        || typeof payload.globalSelection?.provider !== 'string' || typeof payload.globalSelection?.model !== 'string') {
        const error = new Error(copyForDocument().invalidResponse)
        error.code = 'BAD_RESPONSE'
        throw error
      }
      return payload
    }

    function findRoute(catalog, selection) {
      const group = catalog.groups.find(item => item.id === selection.provider)
      return { group, model: group ? (group.models || []).find(item => item.id === selection.model) : undefined }
    }

    function isUsable(selection, catalog) {
      const { model } = findRoute(catalog, selection)
      if (!model) return false
      if (selection.reasoningEffort === undefined) return true
      if (!Array.isArray(model.reasoning?.efforts)
        || !model.reasoning.efforts.some(item => item.id === selection.reasoningEffort)) return false
      return selection.reasoningEffort !== 'off'
        || !OFF_HIDDEN_PROVIDERS.has(selection.provider)
        || model.reasoning.defaultEffort === 'off'
    }

    function effortName(model, effort, copy) {
      if (!model?.reasoning) return ''
      if (effort === undefined) {
        const fallback = model.reasoning.defaultEffort
        const found = (model.reasoning.efforts || []).find(item => item.id === fallback)
        return found ? found.name : (fallback === undefined ? copy.followDefault : fallback)
      }
      const found = (model.reasoning.efforts || []).find(item => item.id === effort)
      return found ? found.name : effort
    }

    function describeRoute(catalog, selection, copy) {
      if (!selection) return ''
      const { group, model } = findRoute(catalog, selection)
      const route = `${group?.name || selection.provider} / ${model?.name || selection.model}`
      if (!model?.reasoning) return route
      return `${route} · ${copy.effortShort} ${effortName(model, selection.reasoningEffort, copy)}`
    }

    function WorkspaceDefaultsSection() {
      const [copy, setCopy] = useState(copyForDocument)
      const [data, setData] = useState(null)
      const dataRef = useRef(null)
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState('')
      const [notice, setNotice] = useState(null)
      const [savingId, setSavingId] = useState(null)
      const savingRef = useRef(false)
      const requestSeq = useRef(0)
      const recentCopy = copyForDocument()
      if (recentCopy.nav !== copy.nav) {
        // Language was switched between renders of the Settings shell.
        setCopy(recentCopy)
      }

      const load = useCallback(async (clearNotice) => {
        const seq = ++requestSeq.current
        setLoading(true)
        if (clearNotice) setNotice(null)
        try {
          const next = await requestJson('/state')
          if (seq !== requestSeq.current) return
          dataRef.current = next
          setData(next)
          setLoadError('')
        } catch (error) {
          if (seq !== requestSeq.current) return
          setLoadError(error instanceof Error ? error.message : String(error))
        } finally {
          if (seq === requestSeq.current) setLoading(false)
        }
      }, [])

      useEffect(() => {
        load(false)
        const onFocus = () => {
          if (!savingRef.current) load(false)
        }
        window.addEventListener('focus', onFocus)
        return () => {
          requestSeq.current += 1
          window.removeEventListener('focus', onFocus)
        }
      }, [load])

      const save = useCallback(async (workspace, selection) => {
        const current = dataRef.current
        if (!current || savingRef.current) return
        savingRef.current = true
        setSavingId(workspace.id)
        setNotice(null)
        let shouldReload = false
        try {
          const next = await requestJson('/override', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ workspaceId: workspace.id, expectedRevision: current.revision, selection }),
          })
          dataRef.current = next
          setData(next)
          setLoadError('')
          setNotice({
            kind: 'success',
            text: selection === null ? copy.savedInherit(workspace.title) : copy.savedFor(workspace.title),
          })
        } catch (error) {
          setNotice({ kind: 'error', text: `${copy.failed}：${error instanceof Error ? error.message : String(error)}` })
          shouldReload = ['REVISION_CONFLICT', 'MODEL_UNAVAILABLE', 'WORKSPACE_NOT_FOUND'].includes(error && error.code)
        } finally {
          savingRef.current = false
          setSavingId(null)
        }
        if (shouldReload) load(false)
      }, [copy, load])

      const saveGlobal = useCallback(async selection => {
        const current = dataRef.current
        if (!current || savingRef.current) return
        savingRef.current = true
        setSavingId(GLOBAL_ID)
        setNotice(null)
        let shouldReload = false
        try {
          const next = await requestJson('/global', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ selection }),
          })
          dataRef.current = next
          setData(next)
          setLoadError('')
          setNotice({ kind: 'success', text: copy.globalSaved(describeRoute(next.catalog, next.globalSelection, copy)) })
        } catch (error) {
          setNotice({ kind: 'error', text: `${copy.failed}：${error instanceof Error ? error.message : String(error)}` })
          shouldReload = ['MODEL_UNAVAILABLE', 'GLOBAL_SAVE_FAILED', 'DEFAULTS_UNAVAILABLE'].includes(error && error.code)
        } finally {
          savingRef.current = false
          setSavingId(null)
        }
        if (shouldReload) load(false)
      }, [copy, load])

      const busy = savingId !== null
      const groups = data ? data.catalog.groups.filter(group =>
        !Array.isArray(data.catalog.routableProviders) || data.catalog.routableProviders.includes(group.id)) : []
      const options = []
      const optionByKey = new Map()
      groups.forEach((group, groupIndex) => {
        ;(group.models || []).forEach((model, modelIndex) => {
          const key = `${groupIndex}:${modelIndex}`
          const option = { key, provider: group.id, model }
          options.push(option)
          optionByKey.set(key, option)
        })
      })
      const optionKey = selection => {
        const found = options.find(option => option.provider === selection.provider && option.model.id === selection.model)
        return found ? found.key : null
      }

      let globalCard = null
      if (data) {
        const global = data.globalSelection
        const globalKey = optionKey(global)
        const globalRoute = findRoute(data.catalog, global)
        const globalReasoning = globalRoute.model?.reasoning
        const globalEfforts = globalReasoning && Array.isArray(globalReasoning.efforts) ? globalReasoning.efforts : []
        const globalOffered = globalEfforts.filter(item => item.id !== 'off'
          || !OFF_HIDDEN_PROVIDERS.has(global.provider) || item.id === globalReasoning?.defaultEffort)
        const globalSavedEffort = global.reasoningEffort !== undefined ? global.reasoningEffort : ''
        const globalEffortKnown = globalSavedEffort === '' || globalOffered.some(item => item.id === globalSavedEffort)
        const globalDisabled = busy || loading

        const globalModelSelect = h('select', {
          id: 'dsh-wsd-global-model', className: 'dsh-wsd-select', value: globalKey || UNAVAILABLE,
          disabled: globalDisabled || options.length === 0,
          'aria-label': `${copy.globalTitle}：${copy.model}`,
          onChange: event => {
            const picked = optionByKey.get(event.target.value)
            if (picked) saveGlobal({ provider: picked.provider, model: picked.model.id })
          },
        },
        !globalKey ? h('option', { value: UNAVAILABLE, disabled: true }, `${copy.unavailableGlobalModel}（${global.provider} / ${global.model}）`) : null,
        groups.map(group => h('optgroup', { key: group.id, label: group.name || group.id },
          (group.models || []).map(model => {
            const option = options.find(item => item.provider === group.id && item.model.id === model.id)
            const isGlobal = global.provider === group.id && global.model === model.id
            return h('option', { key: option.key, value: option.key }, `${model.name || model.id}${isGlobal ? `（${copy.global}）` : ''}`)
          }),
        )))

        let globalEffortSelect
        if (!globalReasoning || globalEfforts.length === 0) {
          globalEffortSelect = h('select', {
            id: 'dsh-wsd-global-effort', className: 'dsh-wsd-select', value: '', disabled: true,
            'aria-label': `${copy.globalTitle}：${copy.effort}`,
          }, h('option', { value: '' }, copy.noEffort))
        } else {
          globalEffortSelect = h('select', {
            id: 'dsh-wsd-global-effort', className: 'dsh-wsd-select', value: globalSavedEffort, disabled: globalDisabled,
            'aria-label': `${copy.globalTitle}：${copy.effort}`,
            onChange: event => {
              const effort = event.target.value
              saveGlobal(effort === ''
                ? { provider: global.provider, model: global.model }
                : { provider: global.provider, model: global.model, reasoningEffort: effort })
            },
          },
          h('option', { value: '' }, `${copy.followDefault}${globalReasoning.defaultEffort === undefined ? '' : `（${effortName(globalRoute.model, undefined, copy)}）`}`),
          !globalEffortKnown ? h('option', { value: globalSavedEffort, disabled: true }, `${copy.unavailableEffort.split('，')[0]}：${globalSavedEffort}`) : null,
          globalOffered.map(effort => h('option', { key: effort.id, value: effort.id }, effort.name || effort.id)))
        }

        const globalFoot = savingId === GLOBAL_ID
          ? h('div', { className: 'dsh-wsd-foot', role: 'status' }, h('span', { className: 'dsh-wsd-saving' }, h('span', { className: 'dsh-wsd-spinner', 'aria-hidden': true }), copy.save))
          : h('div', { className: 'dsh-wsd-foot' }, h('span', { className: 'dsh-wsd-dot custom' }), h('span', null, copy.globalFoot))

        globalCard = h('div', { key: 'global', className: 'dsh-wsd-global' },
          h('div', { className: 'dsh-wsd-global-head' },
            h('span', { className: 'dsh-wsd-global-icon' }, h(Icon, { name: 'spark', size: 18 })),
            h('div', { className: 'dsh-wsd-global-copy' },
              h('h3', { className: 'dsh-wsd-global-title' }, copy.globalLine),
              h('p', { className: 'dsh-wsd-global-hint' }, copy.globalHint),
            ),
          ),
          h('div', { className: 'dsh-wsd-controls' },
            h('div', { className: 'dsh-wsd-field' }, h('label', { className: 'dsh-wsd-label', htmlFor: 'dsh-wsd-global-model' }, copy.model), globalModelSelect),
            h('div', { className: 'dsh-wsd-field' }, h('label', { className: 'dsh-wsd-label', htmlFor: 'dsh-wsd-global-effort' }, copy.effort), globalEffortSelect),
          ),
          globalFoot,
        )
      }

      const header = h('div', { className: 'dsh-wsd-header' },
        h('div', { className: 'dsh-wsd-heading' },
          h('h2', { className: 'dsh-wsd-title' }, copy.title),
          h('p', { className: 'dsh-wsd-intro' }, copy.intro),
        ),
        h('button', {
          type: 'button', className: 'dsh-wsd-button', disabled: loading || busy,
          onClick: () => load(true), 'aria-label': copy.refresh,
        }, h(loading ? 'span' : Icon, loading ? { className: 'dsh-wsd-spinner', 'aria-hidden': true } : { name: 'refresh', size: 14 }), loading ? copy.refreshing : copy.refresh),
      )

      const problem = loadError || (notice && notice.kind === 'error' ? notice.text : '')
      const banners = []
      if (problem) banners.push(h('div', { key: 'problem', className: 'dsh-wsd-notice error', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', null, problem)))
      if (data && notice && notice.kind === 'success') banners.push(h('div', { key: 'saved', className: 'dsh-wsd-notice success', role: 'status' }, h(Icon, { name: 'check', size: 16 }), h('span', null, notice.text)))
      if (data && data.catalog.failures && data.catalog.failures.length > 0) {
        const names = data.catalog.failures.map(item => item.name || item.id).join('、')
        banners.push(h('div', { key: 'partial', className: 'dsh-wsd-notice warn', role: 'status' },
          h(Icon, { name: 'alert', size: 16 }), h('span', null, `${copy.partialTitle}：${names}。${copy.partialHint}`)))
      }

      let content
      if (!data && loading) {
        content = h('div', { className: 'dsh-wsd-state', role: 'status' }, h('span', { className: 'dsh-wsd-spinner', 'aria-hidden': true }), copy.loading)
      } else if (!data) {
        content = h('div', { className: 'dsh-wsd-state error', role: 'alert' }, h('span', null, problem || copy.network),
          h('button', { type: 'button', className: 'dsh-wsd-button', onClick: () => load(true), disabled: loading }, loading ? copy.refreshing : copy.retry))
      } else if (data.workspaces.length === 0) {
        content = [
          globalCard,
          options.length === 0 ? h('div', { key: 'nomodels', className: 'dsh-wsd-notice info', role: 'status' }, h(Icon, { name: 'info', size: 15 }), h('span', null, copy.noModels)) : null,
          h('div', { key: 'empty', className: 'dsh-wsd-empty' }, h('span', { className: 'dsh-wsd-empty-icon' }, h(Icon, { name: 'folder', size: 24 })), h('strong', null, copy.emptyTitle), h('span', null, copy.emptyBody)),
        ]
      } else {
        const global = data.globalSelection
        const rows = data.workspaces.map(workspace => {
          const override = Object.hasOwn(data.overrides, workspace.id) ? data.overrides[workspace.id] : null
          const usable = override ? isUsable(override, data.catalog) : true
          const effective = override && usable ? override : global
          const route = usable ? findRoute(data.catalog, effective) : { model: undefined }
          const modelKey = override ? (optionKey(override) || UNAVAILABLE) : INHERIT
          const reasoning = usable && route.model ? route.model.reasoning : undefined
          const efforts = reasoning && Array.isArray(reasoning.efforts) ? reasoning.efforts : []
          const savedEffort = override && override.reasoningEffort !== undefined ? override.reasoningEffort : ''
          const offered = efforts.filter(item => item.id !== 'off'
            || !OFF_HIDDEN_PROVIDERS.has(effective.provider) || item.id === reasoning?.defaultEffort)
          const savedEffortKnown = savedEffort === '' || offered.some(item => item.id === savedEffort)
          const effortValue = usable ? savedEffort : ''
          const canPickEffort = !!override && usable && !!reasoning && efforts.length > 0
          const disabled = busy || loading
          const idBase = `dsh-wsd-${workspace.id}`
          const title = workspace.title || workspace.path
          const modelSelect = h('select', {
            id: `${idBase}-model`, className: 'dsh-wsd-select', value: modelKey, disabled,
            'aria-label': `${copy.model}：${title}`,
            onChange: event => {
              const value = event.target.value
              if (value === INHERIT) save(workspace, null)
              else {
                const picked = optionByKey.get(value)
                if (picked) save(workspace, { provider: picked.provider, model: picked.model.id })
              }
            },
          },
          h('option', { value: INHERIT }, `${copy.inherit}（${describeRoute(data.catalog, global, copy)}）`),
          override && !optionKey(override) ? h('option', { value: UNAVAILABLE, disabled: true }, `${copy.unavailableModel.split('，')[0]}：${override.provider} / ${override.model}`) : null,
          groups.map(group => h('optgroup', { key: group.id, label: group.name || group.id },
            (group.models || []).map(model => {
              const option = options.find(item => item.provider === group.id && item.model.id === model.id)
              const isGlobal = global.provider === group.id && global.model === model.id
              return h('option', { key: option.key, value: option.key }, `${model.name || model.id}${isGlobal ? `（${copy.global}）` : ''}`)
            }),
          )))

          let effortSelect
          if (!override) {
            effortSelect = h('select', { id: `${idBase}-effort`, className: 'dsh-wsd-select', value: '', disabled: true, 'aria-label': `${copy.effort}：${title}` },
              h('option', { value: '' }, `${copy.inheritEffort}（${describeRoute(data.catalog, global, copy).split(' · ').slice(1).join(' · ') || copy.effortShort}）`))
          } else if (!usable) {
            effortSelect = h('select', { id: `${idBase}-effort`, className: 'dsh-wsd-select', value: '', disabled: true, 'aria-label': `${copy.effort}：${title}` },
              h('option', { value: '' }, copy.unavailableEffort.split('，')[0]))
          } else if (!canPickEffort) {
            effortSelect = h('select', { id: `${idBase}-effort`, className: 'dsh-wsd-select', value: '', disabled: true, 'aria-label': `${copy.effort}：${title}` },
              h('option', { value: '' }, copy.noEffort))
          } else {
            effortSelect = h('select', {
              id: `${idBase}-effort`, className: 'dsh-wsd-select', value: effortValue, disabled,
              'aria-label': `${copy.effort}：${title}`,
              onChange: event => {
                const effort = event.target.value
                save(workspace, effort === ''
                  ? { provider: override.provider, model: override.model }
                  : { provider: override.provider, model: override.model, reasoningEffort: effort })
              },
            },
            h('option', { value: '' }, `${copy.followDefault}${reasoning.defaultEffort === undefined ? '' : `（${effortName(route.model, undefined, copy)}）`}`),
            !savedEffortKnown ? h('option', { value: savedEffort, disabled: true }, `${copy.unavailableEffort.split('，')[0]}：${savedEffort}`) : null,
            offered.map(effort => h('option', { key: effort.id, value: effort.id }, effort.name || effort.id)))
          }

          let foot
          if (savingId === workspace.id) {
            foot = h('div', { className: 'dsh-wsd-foot', role: 'status' }, h('span', { className: 'dsh-wsd-saving' }, h('span', { className: 'dsh-wsd-spinner', 'aria-hidden': true }), copy.save))
          } else if (override && !usable) {
            foot = h('div', { className: 'dsh-wsd-foot warning' }, h('span', { className: 'dsh-wsd-dot custom' }), h('strong', null, copy.fallback),
              h('span', null, `${copy.willUse}：${describeRoute(data.catalog, global, copy)}`))
          } else {
            foot = h('div', { className: 'dsh-wsd-foot' }, h('span', { className: `dsh-wsd-dot${override ? ' custom' : ''}` }),
              h('span', null, override ? copy.custom : copy.inherited), h('strong', null, `${copy.willUse}：${describeRoute(data.catalog, effective, copy)}`))
          }

          return h('li', { key: workspace.id, className: `dsh-wsd-card${override ? ' custom' : ''}` },
            h('div', { className: 'dsh-wsd-card-head' },
              h('div', { className: 'dsh-wsd-identity' },
                h('span', { className: 'dsh-wsd-folder' }, h(Icon, { name: 'folder', size: 18 })),
                h('div', { className: 'dsh-wsd-names' },
                  h('h3', { className: 'dsh-wsd-name' }, title),
                  h('span', { className: 'dsh-wsd-path', title: workspace.path }, workspace.path),
                ),
              ),
              h('span', { className: `dsh-wsd-badge${override ? ' custom' : ''}` }, override ? copy.custom : copy.inherited),
            ),
            h('div', { className: 'dsh-wsd-controls' },
              h('div', { className: 'dsh-wsd-field' }, h('label', { className: 'dsh-wsd-label', htmlFor: `${idBase}-model` }, copy.model), modelSelect),
              h('div', { className: 'dsh-wsd-field' }, h('label', { className: 'dsh-wsd-label', htmlFor: `${idBase}-effort` }, copy.effort), effortSelect),
            ),
            foot,
          )
        })
        content = [
          globalCard,
          options.length === 0 ? h('div', { key: 'nomodels', className: 'dsh-wsd-notice info', role: 'status' }, h(Icon, { name: 'info', size: 15 }), h('span', null, copy.noModels)) : null,
          h('ul', { key: 'list', className: 'dsh-wsd-list' }, rows),
        ]
      }

      return h('section', { className: 'dsh-wsd-section', 'aria-label': copy.title, 'aria-busy': loading || busy },
        header, banners.length > 0 ? banners : null, content)
    }

    let inlineStyle
    return {
      inject: ['slots'],
      apply(ctx) {
        let inserted = false
        try {
          const styles = typeof ctx.get === 'function' ? ctx.get('styles') : undefined
          if (styles && typeof styles.insert === 'function') {
            styles.insert(CSS)
            inserted = true
          }
        } catch (error) {
          console.warn('[workspace-models] styles.insert unavailable; falling back to an inline style element', error)
        }
        if (!inserted && typeof document !== 'undefined' && document.head) {
          inlineStyle = document.getElementById('dsh-workspace-model-defaults-style') || document.createElement('style')
          inlineStyle.id = 'dsh-workspace-model-defaults-style'
          inlineStyle.textContent = CSS
          if (!inlineStyle.parentNode) document.head.appendChild(inlineStyle)
        }
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SECTION,
          order: 15,
          label: () => copyForDocument().nav,
        }, WorkspaceDefaultsSection))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SECTION,
          order: 15,
        }, WorkspaceIcon))
      },
    }
  },
})
