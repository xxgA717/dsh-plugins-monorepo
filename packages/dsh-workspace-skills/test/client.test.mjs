import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

function loadClient() {
  let definition
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  globalThis.window = { __ModuleLoader__: { load(value) { definition = value } } }
  globalThis.document = {
    documentElement: { lang: 'zh-CN', dataset: {} },
    head: { appendChild() {} },
    getElementById() { return null },
    createElement() { return { parentNode: null } },
    addEventListener() {},
    removeEventListener() {},
    activeElement: null,
    contains() { return false },
  }
  try {
    vm.runInThisContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { filename: 'client.js' })
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
  return definition
}

test('client module registers the main page and sidebar entry', () => {
  const definition = loadClient()
  assert.equal(definition.id, 'dsh-workspace-skills')

  const h = (type, props, ...children) => ({ type, props, children })
  const React = {
    createElement: h,
    useEffect() {},
    useRef(value) { return { current: value } },
    useState(value) { return [value, () => {}] },
  }
  const plugin = definition.factory((id) => {
    assert.equal(id, 'react')
    return React
  })
  assert.deepEqual(plugin.inject, ['slots'])

  const inserted = []
  const registrations = []
  const ctx = {
    get(name) {
      assert.equal(name, 'styles')
      return { insert(css) { inserted.push(css) } }
    },
    slots: {
      inject(name, callback) {
        assert.ok(['main', 'sidebar.panellist'].includes(name))
        callback()
      },
      register(config, component) {
        registrations.push({ config, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)

  assert.equal(inserted.length, 1)
  assert.match(inserted[0], /\.dsh-wsk-page\s*\{/)
  assert.match(inserted[0], /\.dsh-wsk-list\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(min\(100%,\s*280px\),\s*1fr\)\);/s)
  assert.match(inserted[0], /\.dsh-wsk-card:not\(\.is-expanded\)\s*\{[^}]*height:\s*260px;/s)
  assert.match(inserted[0], /\.dsh-wsk-card:not\(\.is-expanded\)\s+\.dsh-wsk-summary\s*\{[^}]*flex:\s*1\s+1\s+auto;[^}]*min-height:\s*0;/s)
  assert.match(inserted[0], /\.dsh-wsk-card\.has-summary-action:not\(\.is-expanded\)\s+\.dsh-wsk-summary\s*\{[^}]*padding:\s*17px 22px 4px;/s)
  assert.match(inserted[0], /\.dsh-wsk-card-actions\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*flex-end;/s)
  assert.match(inserted[0], /\.dsh-wsk-summary-action\s*\{[^}]*padding:\s*2px 10px;[^}]*font-size:\s*12px;/s)
  assert.ok(inserted[0].indexOf('.dsh-wsk-desc-action {') < inserted[0].indexOf('.dsh-wsk-summary-action {'), 'summary action overrides must follow the shared button styles')
  assert.match(inserted[0], /\.dsh-wsk-card:not\(\.is-expanded\)\s+\.dsh-wsk-summary-note\s*\{[^}]*-webkit-line-clamp:\s*3;/s)
  assert.match(inserted[0], /\.dsh-wsk-card:not\(\.is-expanded\)\s+\.dsh-wsk-summary-desc\s*\{[^}]*-webkit-line-clamp:\s*5;/s)
  assert.match(inserted[0], /\.dsh-wsk-desc\s*\{[^}]*line-height:\s*20px;/s)
  assert.doesNotMatch(inserted[0], /\.dsh-wsk-desc\s*\{[^}]*-webkit-line-clamp/s)
  assert.match(inserted[0], /\.dsh-wsk-translation-mark\s*\{/)
  assert.match(inserted[0], /\.dsh-wsk-desc-action:focus-visible\s*\{/)
  assert.match(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), /expanded \? null : h\([\s\S]*?dsh-wsk-summary-desc/)
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /requestJson\(`\$\{ROUTE\}\/translate`/)
  assert.match(source, /descriptionTranslation: result\.translation/)
  assert.match(source, /showOriginal \? t\.showTranslation : t\.showOriginal/)
  assert.match(source, /const summaryAction = !expanded && \(translatedDescription \|\| skill\.translationNeeded\)/)
  assert.match(source, /h\('div', \{ className: 'dsh-wsk-card-actions' \}, translationControl\(' dsh-wsk-summary-action'\)\)/)
  assert.match(source, /summaryAction,\s*expanded \? h\(/)
  assert.match(inserted[0], /\.dsh-wsk-card\.is-expanded\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;/s)
  assert.equal(registrations.length, 2)

  const main = registrations.find((entry) => entry.config.name === 'main')
  assert.ok(main)
  assert.equal(main.config.key, 'dsh-workspace-skills')
  assert.equal(typeof main.component, 'function')

  const panel = registrations.find((entry) => entry.config.name === 'sidebar.panellist')
  assert.ok(panel)
  assert.equal(panel.config.id, 'dsh-workspace-skills')
  assert.equal(typeof panel.config.order, 'number')
  assert.equal(typeof panel.config.label, 'function')
  assert.equal(typeof panel.config.label(), 'string')
  assert.ok(panel.config.label().length > 0)
  assert.equal(typeof panel.component, 'function')
})

test('collapsed skill cards expose translation controls and toggle original text', () => {
  const definition = loadClient()
  const h = (type, props, ...children) => ({ type, props: props || {}, children })
  const previousDocument = globalThis.document
  globalThis.document = { documentElement: { lang: 'zh-CN' } }

  function hookRuntime() {
    const states = []
    let index = 0
    return {
      states,
      useState(initial) {
        const slot = index++
        if (!(slot in states)) states[slot] = typeof initial === 'function' ? initial() : initial
        return [states[slot], (next) => { states[slot] = typeof next === 'function' ? next(states[slot]) : next }]
      },
      useRef(value) { return { current: value } },
      render(component, props) {
        index = 0
        return component(props)
      },
    }
  }

  let activeRuntime = hookRuntime()
  const React = {
    createElement: h,
    useEffect() {},
    useRef(value) { return activeRuntime.useRef(value) },
    useState(initial) { return activeRuntime.useState(initial) },
  }
  const plugin = definition.factory(() => React)
  const registrations = []
  plugin.apply({
    get() { return { insert() {} } },
    slots: {
      inject(name, callback) { callback() },
      register(config, component) { registrations.push({ config, component }) },
    },
  })

  const workspace = { id: 'ws-1', title: 'Workspace One', path: 'C:/workspace-one', workspaceExists: true }
  const baseSkill = {
    id: 'ws-1/english-skill',
    workspaceId: 'ws-1',
    workspaceTitle: 'Workspace One',
    workspacePath: workspace.path,
    rootLabel: '.dsh/skills',
    userLevel: false,
    entry: 'english-skill',
    kind: 'directory',
    name: 'english-skill',
    declaredName: 'english-skill',
    description: 'Create a user interface.',
    descriptionTranslation: null,
    translationNeeded: true,
    whenToUse: '',
    valid: true,
    issues: [],
    sizeBytes: 120,
    fileCount: 1,
    updatedAt: '2026-12-26T00:00:00.000Z',
    note: '',
    global: false,
    workspaces: null,
    effectiveWorkspaceIds: ['ws-1'],
    enabledCount: 1,
    defaultAll: true,
  }
  const translatedSkill = {
    ...baseSkill,
    id: 'ws-1/translated-skill',
    entry: 'translated-skill',
    name: 'translated-skill',
    declaredName: 'translated-skill',
    descriptionTranslation: { text: '创建一个用户界面。', targetLanguage: 'zh-CN' },
  }
  const chineseSkill = {
    ...baseSkill,
    id: 'ws-1/chinese-skill',
    entry: 'chinese-skill',
    name: 'chinese-skill',
    declaredName: 'chinese-skill',
    description: '创建用户界面。',
    translationNeeded: false,
  }
  const snapshot = {
    ok: true,
    version: 3,
    settingsAvailable: true,
    workspaces: [workspace],
    skills: [baseSkill, translatedSkill, chineseSkill],
  }

  const nodes = []
  const mainRuntime = hookRuntime()
  mainRuntime.states[0] = snapshot
  mainRuntime.states[1] = false
  activeRuntime = mainRuntime
  const main = registrations.find((entry) => entry.config.name === 'main')
  const page = mainRuntime.render(main.component, {})
  const visit = (node) => {
    if (Array.isArray(node)) { node.forEach(visit); return }
    if (!node || typeof node !== 'object') return
    nodes.push(node)
    if (node.children) visit(node.children)
  }
  visit(page)
  const cards = nodes.filter((node) => typeof node.type === 'function' && node.type.name === 'SkillCard')
  assert.equal(cards.length, 3)

  const byClass = (tree, className) => {
    const found = []
    const collect = (node) => {
      if (Array.isArray(node)) { node.forEach(collect); return }
      if (!node || typeof node !== 'object') return
      if (typeof node.type === 'string' && String(node.props.className || '').split(/\s+/).includes(className)) found.push(node)
      if (node.children) collect(node.children)
    }
    collect(tree)
    return found
  }
  const text = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(text).join('')
    if (!node || typeof node !== 'object' || typeof node.type === 'function') return ''
    return text(node.children)
  }

  // An untranslated English card: the button is a sibling of the summary, not nested inside it.
  let calls = 0
  const englishRuntime = hookRuntime()
  const englishProps = { ...cards[0].props, onTranslate: () => { calls += 1 } }
  activeRuntime = englishRuntime
  let english = englishRuntime.render(cards[0].type, englishProps)
  assert.equal(byClass(english, 'dsh-wsk-card')[0].props.className, 'dsh-wsk-card has-summary-action')
  assert.equal(byClass(english, 'dsh-wsk-summary').length, 1)
  assert.equal(byClass(byClass(english, 'dsh-wsk-summary')[0], 'dsh-wsk-desc-action').length, 0)
  assert.equal(byClass(english, 'dsh-wsk-card-actions').length, 1)
  let action = byClass(english, 'dsh-wsk-summary-action')
  assert.equal(action.length, 1)
  assert.equal(action[0].props.disabled, false)
  assert.equal(text(action[0]), '翻译')
  action[0].props.onClick()
  assert.equal(calls, 1)
  english = englishRuntime.render(cards[0].type, { ...englishProps, translating: true })
  action = byClass(english, 'dsh-wsk-summary-action')
  assert.equal(action[0].props.disabled, true)
  assert.equal(action[0].props['aria-busy'], 'true')
  assert.equal(text(action[0]), '翻译中…')
  assert.equal(byClass(english, 'dsh-wsk-details').length, 0)
  // Expanding moves the action into the details area; it is not shown twice.
  byClass(english, 'dsh-wsk-summary')[0].props.onClick()
  english = englishRuntime.render(cards[0].type, englishProps)
  assert.equal(byClass(english, 'dsh-wsk-card-actions').length, 0)
  assert.equal(byClass(english, 'dsh-wsk-details').length, 1)
  assert.equal(byClass(byClass(english, 'dsh-wsk-desc-tools')[0], 'dsh-wsk-desc-action').length, 1)

  // A translated card shows Chinese in the collapsed tile and switches back to the original.
  const translatedRuntime = hookRuntime()
  const translatedProps = cards[1].props
  activeRuntime = translatedRuntime
  let translated = translatedRuntime.render(cards[1].type, translatedProps)
  let summaryDescription = byClass(translated, 'dsh-wsk-summary-desc')[0]
  action = byClass(translated, 'dsh-wsk-summary-action')
  assert.equal(text(summaryDescription), '译创建一个用户界面。')
  assert.equal(text(action[0]), '显示原文')
  action[0].props.onClick()
  translated = translatedRuntime.render(cards[1].type, translatedProps)
  summaryDescription = byClass(translated, 'dsh-wsk-summary-desc')[0]
  action = byClass(translated, 'dsh-wsk-summary-action')
  assert.equal(text(summaryDescription), 'Create a user interface.')
  assert.equal(text(action[0]), '显示中文')
  action[0].props.onClick()
  translated = translatedRuntime.render(cards[1].type, translatedProps)
  assert.equal(text(byClass(translated, 'dsh-wsk-summary-desc')[0]), '译创建一个用户界面。')

  // A description that is already Chinese stays unchanged and has no translation footer.
  activeRuntime = hookRuntime()
  const chinese = activeRuntime.render(cards[2].type, cards[2].props)
  assert.equal(byClass(chinese, 'dsh-wsk-card')[0].props.className, 'dsh-wsk-card')
  assert.equal(byClass(chinese, 'dsh-wsk-card-actions').length, 0)
  assert.equal(text(byClass(chinese, 'dsh-wsk-summary-desc')[0]), '创建用户界面。')

  if (previousDocument === undefined) delete globalThis.document
  else globalThis.document = previousDocument
})
