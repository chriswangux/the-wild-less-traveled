/* @vendored _OS/lib/design-controller/design-controller.js — edit the source, then re-copy */
/**
 * ChrisOS Design Controller — Vanilla JS IIFE
 *
 * Zero-dependency, self-contained design parameter panel.
 * Include via <script> tag, then call DesignController.init(config).
 * Toggle with Cmd+Shift+D (Ctrl+Shift+D on Windows/Linux).
 *
 * Usage:
 *   <script src="path/to/_OS/lib/design-controller/design-controller.js"></script>
 *   <script>
 *     DesignController.init({
 *       storageKey: 'my-project-design-params',
 *       sections: [
 *         { title: 'Colors', controls: [
 *           { key: 'bg', label: 'Background', type: 'color', cssVar: '--bg' },
 *           { key: 'fontSize', label: 'Font size', type: 'slider', cssVar: '--font-size', min: 12, max: 24, step: 1, unit: 'px' },
 *         ]},
 *       ],
 *       defaults: { bg: '#1A1816', fontSize: 14 },
 *     })
 *   </script>
 */
;(function () {
  'use strict'

  /* ─── State ─── */
  let _config = null
  let _values = {}
  let _panel = null
  let _isOpen = false
  let _hasCustomDefaults = false

  /* ─── Helpers ─── */

  function hexFromColor(val) {
    if (!val || typeof val !== 'string') return '#000000'
    if (val.startsWith('#')) return val.length === 4
      ? '#' + val[1]+val[1] + val[2]+val[2] + val[3]+val[3]
      : val
    var m = val.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)
    if (m) return '#' + [m[1],m[2],m[3]].map(function(c){return parseInt(c).toString(16).padStart(2,'0')}).join('')
    return '#000000'
  }

  function formatValue(val, step) {
    if (typeof val !== 'number') return String(val)
    if (step && step < 1) return val.toFixed(2)
    return String(val)
  }

  /** Read a CSS custom property from the page, trying multiple common names */
  function getThemeVar(names, fallback) {
    var cs = getComputedStyle(document.documentElement)
    for (var i = 0; i < names.length; i++) {
      var v = cs.getPropertyValue(names[i]).trim()
      if (v) return v
    }
    return fallback
  }

  function getTheme() {
    // Detect if the app is in light or dark mode
    var bg = getThemeVar(['--color-bg','--bg','--dc-bg'], '#1A1816')
    var isLight = false
    if (bg.startsWith('#')) {
      var hex = bg.replace('#','')
      if (hex.length === 3) hex = hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2]
      var r = parseInt(hex.substr(0,2),16), g = parseInt(hex.substr(2,2),16), b = parseInt(hex.substr(4,2),16)
      isLight = (r*0.299 + g*0.587 + b*0.114) > 140
    }
    return {
      bg: getThemeVar(['--color-surface','--surface','--color-bg-surface','--dc-surface'], isLight ? '#EBE7E1' : '#22201D'),
      text: getThemeVar(['--color-text-primary','--text-primary','--color-text','--text','--dc-text-primary'], isLight ? '#2A2420' : '#E8E2DA'),
      textMuted: getThemeVar(['--color-text-muted','--text-muted','--dc-text-muted'], isLight ? '#6B6B6B' : '#8C8078'),
      textSecondary: getThemeVar(['--color-text-secondary','--text-secondary','--dc-text-secondary'], isLight ? '#4A4A4A' : '#B8AD9E'),
      accent: getThemeVar(['--color-accent','--accent','--dc-accent'], isLight ? '#8A6820' : '#C8A064'),
      border: isLight ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.08)',
      borderSubtle: isLight ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.04)',
      controlBg: isLight ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.04)',
      controlBorder: isLight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)',
      shadow: isLight
        ? '0 8px 32px rgba(0,0,0,0.12), 0 2px 8px rgba(0,0,0,0.08)'
        : '0 8px 32px rgba(0,0,0,0.5), 0 2px 8px rgba(0,0,0,0.3)',
      isLight: isLight,
    }
  }

  /* ─── localStorage ─── */

  function customDefaultsKey() {
    return _config ? _config.storageKey + ':defaults' : null
  }

  function loadSaved() {
    if (!_config) return null
    try {
      var raw = localStorage.getItem(_config.storageKey)
      if (raw) return JSON.parse(raw)
    } catch(e) {}
    return null
  }

  function loadCustomDefaults() {
    var key = customDefaultsKey()
    if (!key) return null
    try {
      var raw = localStorage.getItem(key)
      if (raw) return JSON.parse(raw)
    } catch(e) {}
    return null
  }

  function autoSave() {
    if (!_config) return
    try {
      localStorage.setItem(_config.storageKey, JSON.stringify(_values))
    } catch(e) {}
  }

  /* ─── CSS Application ─── */

  // Every applied value is also announced, so JS consumers (WebGL scenes, canvases) can follow
  // the panel without polling computed styles:
  //   document.addEventListener('designcontroller:change', e => e.detail /* { key, value, cssVar } */)
  function notify(ctrl, val) {
    try {
      document.dispatchEvent(new CustomEvent('designcontroller:change', {
        detail: { key: ctrl.key, value: val, cssVar: ctrl.cssVar },
      }))
    } catch(e) {}
  }

  function applyAll() {
    if (!_config) return
    var root = document.documentElement
    _config.sections.forEach(function(section) {
      section.controls.forEach(function(ctrl) {
        var val = _values[ctrl.key]
        if (val === undefined) return
        if (ctrl.type === 'slider') {
          root.style.setProperty(ctrl.cssVar, val + (ctrl.unit || ''))
        } else {
          root.style.setProperty(ctrl.cssVar, String(val))
        }
        notify(ctrl, val)
      })
    })
  }

  function applySingle(ctrl, val) {
    if (ctrl.type === 'slider') {
      document.documentElement.style.setProperty(ctrl.cssVar, val + (ctrl.unit || ''))
    } else {
      document.documentElement.style.setProperty(ctrl.cssVar, String(val))
    }
    notify(ctrl, val)
  }

  function findControl(key) {
    if (!_config) return null
    for (var i = 0; i < _config.sections.length; i++) {
      var controls = _config.sections[i].controls
      for (var j = 0; j < controls.length; j++) if (controls[j].key === key) return controls[j]
    }
    return null
  }

  function rebuildIfOpen() {
    if (!_isOpen) return
    destroyPanel()
    buildPanel()
    _panel.style.transform = 'translateX(0) scale(1)'
    _panel.style.opacity = '1'
  }

  // Programmatic write (agent API parity with the panel): applies, persists, refreshes the panel.
  function setValue(key, val) {
    if (!_config) return
    _values[key] = val
    var ctrl = findControl(key)
    if (ctrl) applySingle(ctrl, val)
    autoSave()
    rebuildIfOpen()
  }

  // Swap sections at runtime (e.g. per-scene controls). New keys take their default unless a
  // saved value exists; values for keys that leave the panel are kept for when they return.
  function configure(next) {
    if (!_config) return
    if (next.sections) _config.sections = next.sections
    if (next.defaults) {
      _config.defaults = Object.assign({}, _config.defaults || {}, next.defaults)
      Object.keys(next.defaults).forEach(function(k) {
        if (_values[k] === undefined) _values[k] = next.defaults[k]
      })
    }
    applyAll()
    rebuildIfOpen()
  }

  /* ─── DOM Building ─── */

  function el(tag, styles, children) {
    var node = document.createElement(tag)
    if (styles) Object.assign(node.style, styles)
    if (typeof children === 'string') node.textContent = children
    else if (Array.isArray(children)) children.forEach(function(c){ if(c) node.appendChild(c) })
    return node
  }

  function buildControlRow(ctrl, t) {
    var row = el('div', {
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      padding: '4px 0', gap: '12px', minHeight: '30px',
    })

    var label = el('label', {
      fontSize: '12px', color: t.textMuted, whiteSpace: 'nowrap',
      minWidth: '110px', flexShrink: '0',
    }, ctrl.label)
    row.appendChild(label)

    if (ctrl.type === 'color') {
      var wrapper = el('div', { display: 'flex', alignItems: 'center', gap: '8px' })

      var colorInput = document.createElement('input')
      colorInput.type = 'color'
      colorInput.value = hexFromColor(String(_values[ctrl.key] || ''))
      Object.assign(colorInput.style, {
        width: '28px', height: '28px', border: '1px solid ' + t.controlBorder,
        borderRadius: '4px', background: 'none', cursor: 'pointer', padding: '0', flexShrink: '0',
      })

      var textInput = document.createElement('input')
      textInput.type = 'text'
      textInput.value = String(_values[ctrl.key] || '')
      Object.assign(textInput.style, {
        width: '100px', fontSize: '11px', fontFamily: 'monospace', color: t.textSecondary,
        background: t.controlBg, border: '1px solid ' + t.controlBorder,
        borderRadius: '4px', padding: '3px 6px', outline: 'none',
      })

      colorInput.addEventListener('input', function(e) {
        _values[ctrl.key] = e.target.value
        textInput.value = e.target.value
        applySingle(ctrl, e.target.value)
        autoSave()
      })
      textInput.addEventListener('input', function(e) {
        _values[ctrl.key] = e.target.value
        colorInput.value = hexFromColor(e.target.value)
        applySingle(ctrl, e.target.value)
        autoSave()
      })

      wrapper.appendChild(colorInput)
      wrapper.appendChild(textInput)
      row.appendChild(wrapper)

    } else if (ctrl.type === 'slider') {
      var sliderWrap = el('div', { display: 'flex', alignItems: 'center', gap: '8px', flex: '1', maxWidth: '240px' })

      var slider = document.createElement('input')
      slider.type = 'range'
      slider.min = ctrl.min != null ? ctrl.min : 0
      slider.max = ctrl.max != null ? ctrl.max : 100
      slider.step = ctrl.step != null ? ctrl.step : 1
      slider.value = _values[ctrl.key] != null ? _values[ctrl.key] : slider.min
      Object.assign(slider.style, {
        flex: '1', height: '4px', appearance: 'none', WebkitAppearance: 'none',
        background: t.controlBg, borderRadius: '2px', outline: 'none',
        cursor: 'pointer', accentColor: t.accent,
      })

      var valLabel = el('span', {
        fontSize: '11px', fontFamily: 'monospace', color: t.textMuted,
        minWidth: '52px', textAlign: 'right', flexShrink: '0',
      }, formatValue(Number(slider.value), ctrl.step) + (ctrl.unit || ''))

      slider.addEventListener('input', function(e) {
        var v = parseFloat(e.target.value)
        _values[ctrl.key] = v
        valLabel.textContent = formatValue(v, ctrl.step) + (ctrl.unit || '')
        applySingle(ctrl, v)
        autoSave()
      })

      sliderWrap.appendChild(slider)
      sliderWrap.appendChild(valLabel)
      row.appendChild(sliderWrap)

    } else if (ctrl.type === 'select') {
      var select = document.createElement('select')
      Object.assign(select.style, {
        fontSize: '12px', color: t.textSecondary, background: t.controlBg,
        border: '1px solid ' + t.controlBorder, borderRadius: '4px',
        padding: '4px 8px', outline: 'none', cursor: 'pointer', maxWidth: '200px',
      })
      ;(ctrl.options || []).forEach(function(opt) {
        var option = document.createElement('option')
        option.value = opt.value
        option.textContent = opt.label
        if (String(_values[ctrl.key]) === opt.value) option.selected = true
        select.appendChild(option)
      })
      select.addEventListener('change', function(e) {
        _values[ctrl.key] = e.target.value
        applySingle(ctrl, e.target.value)
        autoSave()
      })
      row.appendChild(select)
    }

    return row
  }

  function buildPanel() {
    var t = getTheme()

    // Floating panel — no overlay, no backdrop dimming
    _panel = el('div', {
      position: 'fixed', top: '16px', right: '16px', bottom: '16px',
      width: '380px', maxWidth: 'calc(100vw - 32px)',
      overflow: 'hidden', zIndex: '99999',
      background: t.bg, border: '1px solid ' + t.border,
      borderRadius: '12px',
      display: 'flex', flexDirection: 'column',
      boxShadow: t.shadow,
      backdropFilter: 'blur(40px)', WebkitBackdropFilter: 'blur(40px)',
      transform: 'translateX(20px) scale(0.98)', opacity: '0',
      transition: 'transform 0.3s cubic-bezier(0.16,1,0.3,1), opacity 0.3s cubic-bezier(0.16,1,0.3,1)',
    })

    // Scrollable content area (header + sections)
    var scrollArea = el('div', {
      flex: '1', minHeight: '0', overflowY: 'auto',
      padding: '20px 24px 0 24px',
    })

    // Custom scrollbar styles
    var scrollColor = t.isLight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)'
    var scrollHover = t.isLight ? 'rgba(0,0,0,0.15)' : 'rgba(255,255,255,0.15)'
    var styleTag = document.createElement('style')
    styleTag.id = 'dc-scrollbar-style'
    styleTag.textContent = [
      '.dc-scroll::-webkit-scrollbar{width:6px}',
      '.dc-scroll::-webkit-scrollbar-track{background:transparent}',
      '.dc-scroll::-webkit-scrollbar-thumb{background:'+scrollColor+';border-radius:3px}',
      '.dc-scroll::-webkit-scrollbar-thumb:hover{background:'+scrollHover+'}',
    ].join('')
    if (!document.getElementById('dc-scrollbar-style')) document.head.appendChild(styleTag)
    scrollArea.classList.add('dc-scroll')

    // Header
    var header = el('div', {
      display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
      marginBottom: '12px', paddingBottom: '12px', borderBottom: '1px solid ' + t.borderSubtle,
    })

    var headerLeft = el('div', {})
    var title = el('h2', {
      fontFamily: 'Georgia, serif', fontStyle: 'italic', fontSize: '16px',
      fontWeight: '400', color: t.accent, margin: '0', lineHeight: '1.3',
    }, 'Design Dashboard')
    var subtitle = el('p', {
      fontSize: '10px', color: t.textMuted, margin: '3px 0 0 0',
      letterSpacing: '0.5px', textTransform: 'uppercase',
    }, 'Auto-saves on change \u2022 \u2318\u21E7D')
    headerLeft.appendChild(title)
    headerLeft.appendChild(subtitle)

    var closeBtn = el('button', {
      background: 'none', border: 'none', color: t.textMuted, cursor: 'pointer',
      padding: '4px', borderRadius: '4px', display: 'flex', alignItems: 'center',
      justifyContent: 'center', transition: 'color 0.2s', fontSize: '16px', lineHeight: '1',
    }, '\u2715')
    closeBtn.addEventListener('click', close)
    closeBtn.addEventListener('mouseenter', function(){ closeBtn.style.color = t.text })
    closeBtn.addEventListener('mouseleave', function(){ closeBtn.style.color = t.textMuted })

    header.appendChild(headerLeft)
    header.appendChild(closeBtn)
    scrollArea.appendChild(header)

    // Sections
    _config.sections.forEach(function(section) {
      var sectionEl = el('div', { marginBottom: '8px' })

      var sectionTitle = el('h3', {
        fontSize: '10px', fontWeight: '600', color: t.textMuted,
        textTransform: 'uppercase', letterSpacing: '1.2px',
        margin: '8px 0 6px 0', paddingBottom: '4px',
        borderBottom: '1px solid ' + t.borderSubtle,
      }, section.title)
      sectionEl.appendChild(sectionTitle)

      section.controls.forEach(function(ctrl) {
        sectionEl.appendChild(buildControlRow(ctrl, t))
      })

      scrollArea.appendChild(sectionEl)
    })

    _panel.appendChild(scrollArea)

    // Actions bar — outside scroll area, pinned to bottom
    var actions = el('div', {
      display: 'flex', gap: '6px', padding: '12px 24px 20px 24px',
      borderTop: '1px solid ' + t.borderSubtle,
      flexShrink: '0',
    })

    function makeBtn(text, primary) {
      var accentBg = t.isLight ? 'rgba(138,104,32,0.1)' : 'rgba(200,160,100,0.1)'
      var accentBgHover = t.isLight ? 'rgba(138,104,32,0.18)' : 'rgba(200,160,100,0.18)'
      var accentBorder = t.isLight ? 'rgba(138,104,32,0.2)' : 'rgba(200,160,100,0.2)'
      var btn = el('button', {
        flex: '1', fontSize: '11px', fontWeight: '500',
        color: primary ? t.accent : t.textMuted,
        background: primary ? accentBg : t.controlBg,
        border: '1px solid ' + (primary ? accentBorder : t.controlBorder),
        borderRadius: '6px', padding: '7px 10px', cursor: 'pointer',
        transition: 'all 0.2s', whiteSpace: 'nowrap',
      }, text)
      btn.addEventListener('mouseenter', function(){
        btn.style.background = primary ? accentBgHover : (t.isLight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)')
      })
      btn.addEventListener('mouseleave', function(){
        btn.style.background = primary ? accentBg : t.controlBg
      })
      return btn
    }

    // Reset — split button with dropdown when custom defaults exist
    var resetWrap = el('div', { flex: '1', position: 'relative' })
    var resetBtnGroup = el('div', { display: 'flex', borderRadius: '6px', overflow: 'hidden', border: '1px solid ' + t.controlBorder })

    var resetBtn = el('button', {
      flex: '1', fontSize: '11px', fontWeight: '500', color: t.textMuted,
      background: t.controlBg, border: 'none', padding: '7px 10px',
      cursor: 'pointer', transition: 'all 0.2s', whiteSpace: 'nowrap',
    }, 'Reset')
    resetBtn.addEventListener('click', function() {
      reset()
      close()
      destroyPanel()
      buildPanel()
      open()
    })
    resetBtnGroup.appendChild(resetBtn)

    if (_hasCustomDefaults) {
      var chevronBtn = el('button', {
        width: '24px', fontSize: '9px', color: t.textMuted,
        background: t.controlBg, border: 'none',
        borderLeft: '1px solid ' + t.controlBorder,
        cursor: 'pointer', transition: 'all 0.2s',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      })
      chevronBtn.innerHTML = '<svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor"><path d="M1 3l3 3 3-3z"/></svg>'

      var factoryMenu = el('div', {
        position: 'absolute', bottom: '100%', left: '0', right: '0',
        marginBottom: '4px', background: t.bg, border: '1px solid ' + t.border,
        borderRadius: '6px', padding: '4px', boxShadow: t.shadow, zIndex: '1',
        display: 'none',
      })

      var dangerColor = t.isLight ? '#8B4513' : '#CC7755'
      var dangerBg = t.isLight ? 'rgba(139,69,19,0.08)' : 'rgba(204,119,85,0.08)'
      var dangerBorder = t.isLight ? 'rgba(139,69,19,0.15)' : 'rgba(204,119,85,0.15)'

      var factoryBtn = el('button', {
        width: '100%', fontSize: '11px', color: dangerColor,
        background: dangerBg, border: '1px solid ' + dangerBorder,
        borderRadius: '4px', padding: '6px 8px', cursor: 'pointer',
        transition: 'all 0.2s', whiteSpace: 'nowrap',
      }, 'Factory Reset')
      factoryBtn.addEventListener('click', function() {
        resetToFactory()
        close()
        destroyPanel()
        buildPanel()
        open()
      })
      factoryMenu.appendChild(factoryBtn)

      chevronBtn.addEventListener('click', function(e) {
        e.stopPropagation()
        factoryMenu.style.display = factoryMenu.style.display === 'none' ? 'block' : 'none'
      })

      // Close menu on outside click
      document.addEventListener('mousedown', function handler(e) {
        if (!resetWrap.contains(e.target)) {
          factoryMenu.style.display = 'none'
        }
      })

      resetBtnGroup.appendChild(chevronBtn)
      resetWrap.appendChild(factoryMenu)
    }

    resetWrap.appendChild(resetBtnGroup)

    var exportBtn = makeBtn('Export CSS', false)
    exportBtn.addEventListener('click', function() {
      exportCSS()
      exportBtn.textContent = 'Copied!'
      setTimeout(function(){ exportBtn.textContent = 'Export CSS' }, 2000)
    })

    var saveDefaultBtn = makeBtn('Set as Default', true)
    saveDefaultBtn.addEventListener('click', function() {
      saveAsDefault()
      saveDefaultBtn.textContent = 'Saved!'
      _hasCustomDefaults = true
      setTimeout(function(){ saveDefaultBtn.textContent = 'Set as Default' }, 2000)
    })

    actions.appendChild(resetWrap)
    actions.appendChild(exportBtn)
    actions.appendChild(saveDefaultBtn)

    // Hint text when custom defaults exist
    if (_hasCustomDefaults) {
      var hint = el('p', {
        fontSize: '9px', color: t.textMuted, margin: '4px 0 0 0',
        textAlign: 'center', opacity: '0.7',
      }, 'Reset returns to your saved defaults')
      actions.appendChild(hint)
    }

    _panel.appendChild(actions)

    document.body.appendChild(_panel)
  }

  function destroyPanel() {
    if (_panel && _panel.parentNode) {
      _panel.parentNode.removeChild(_panel)
    }
    _panel = null
  }

  /* ─── Open / Close ─── */

  function open() {
    if (_isOpen) return
    _isOpen = true
    if (!_panel) buildPanel()
    requestAnimationFrame(function() {
      _panel.style.transform = 'translateX(0) scale(1)'
      _panel.style.opacity = '1'
    })
  }

  function close() {
    if (!_isOpen) return
    _isOpen = false
    if (_panel) {
      _panel.style.transform = 'translateX(20px) scale(0.98)'
      _panel.style.opacity = '0'
    }
    setTimeout(function() {
      destroyPanel()
    }, 300)
  }

  function toggle() {
    if (_isOpen) close()
    else open()
  }

  /* ─── Reset ─── */

  // Reset to custom defaults if they exist, otherwise code defaults
  function reset() {
    if (!_config) return
    var custom = loadCustomDefaults()
    var defs = custom || Object.assign({}, _config.defaults || {})
    _values = Object.assign({}, defs)
    // Controls without a default (e.g. colour overrides) must also drop their inline value.
    var root = document.documentElement
    _config.sections.forEach(function(section) {
      section.controls.forEach(function(ctrl) {
        if (_values[ctrl.key] === undefined) root.style.removeProperty(ctrl.cssVar)
      })
    })
    applyAll()
    autoSave()
  }

  // Reset all the way to code defaults and clear custom defaults
  function resetToFactory() {
    if (!_config) return
    var defs = _config.defaults || {}
    _values = Object.assign({}, defs)
    var root = document.documentElement
    _config.sections.forEach(function(section) {
      section.controls.forEach(function(ctrl) {
        root.style.removeProperty(ctrl.cssVar)
      })
    })
    localStorage.removeItem(_config.storageKey)
    var cdk = customDefaultsKey()
    if (cdk) localStorage.removeItem(cdk)
    _hasCustomDefaults = false
    applyAll()
  }

  // Save current values as the user's personal defaults
  function saveAsDefault() {
    if (!_config) return
    var key = customDefaultsKey()
    if (!key) return
    try {
      localStorage.setItem(key, JSON.stringify(_values))
      _hasCustomDefaults = true
    } catch(e) {}
  }

  /* ─── Export CSS ─── */

  function exportCSS() {
    if (!_config) return ''
    var lines = ['/* Design Controller — Exported Values */\n:root {']
    _config.sections.forEach(function(section) {
      lines.push('\n  /* ' + section.title + ' */')
      section.controls.forEach(function(ctrl) {
        var val = _values[ctrl.key]
        if (val === undefined) return
        var unit = ctrl.type === 'slider' ? (ctrl.unit || '') : ''
        lines.push('  ' + ctrl.cssVar + ': ' + val + unit + ';')
      })
    })
    lines.push('}')
    var css = lines.join('\n')
    if (navigator.clipboard) {
      navigator.clipboard.writeText(css)
    }
    return css
  }

  /* ─── Keyboard ─── */

  function handleKeydown(e) {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault()
      toggle()
    }
    if (e.key === 'Escape' && _isOpen) {
      close()
    }
  }

  /* ─── Init ─── */

  function init(config) {
    _config = config
    // Load saved or use defaults
    var saved = loadSaved()
    _values = saved || Object.assign({}, config.defaults || {})
    // Check if user has custom defaults saved
    _hasCustomDefaults = loadCustomDefaults() !== null
    // Apply saved values on init (even before panel is opened)
    applyAll()
    // Wire keyboard shortcut
    document.addEventListener('keydown', handleKeydown)
  }

  /* ─── Public API ─── */

  window.DesignController = {
    init: init,
    open: open,
    close: close,
    toggle: toggle,
    reset: reset,
    resetToFactory: resetToFactory,
    saveAsDefault: saveAsDefault,
    exportCSS: exportCSS,
    getValues: function() { return Object.assign({}, _values) },
    set: setValue,
    configure: configure,
    hasCustomDefaults: function() { return _hasCustomDefaults },
    isOpen: function() { return _isOpen },
  }
})()
