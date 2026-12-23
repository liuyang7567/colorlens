const searches = [
  ['#note-search', '清空笔记搜索'],
  ['#workbench-command-query', '清空功能搜索'],
  ['#snapshot-search', '清空快照搜索'],
  ['#template-search', '清空模板搜索'],
  ['.guide-index input', '清空指南搜索'],
  ['#capture-search', '清空采集实验搜索', '#capture-search-button'],
  ['#inventory-query', '清空库存搜索', 'submit'],
  ['#sample-query', '清空样本搜索', 'submit'],
  ['#sample-note-query', '清空关联实验搜索', '#sample-find-notes'],
  ['#team-note-query', '清空评阅实验搜索', '#team-find-notes'],
] as const

export function mountSearchClears() {
  for (const [selector, name, refresh] of searches) {
    const input = document.querySelector<HTMLInputElement>(selector)
    const label = input?.closest('label')
    if (!input || !label || label.parentElement?.matches('.spectral-search-field')) continue

    const field = document.createElement('div')
    field.className = 'spectral-search-field'
    const clear = document.createElement('button')
    clear.type = 'button'
    clear.className = 'spectral-search-clear'
    clear.setAttribute('aria-label', name)
    clear.title = name
    clear.textContent = '×'
    // Let CSS track empty values even when a form reset changes the input without an event.
    if (!input.placeholder) input.placeholder = ' '
    label.replaceWith(field)
    field.append(label, clear)

    clear.addEventListener('click', () => {
      if (!input.value || input.matches(':disabled,[readonly]') || input.closest('[inert]')) return
      input.value = ''
      input.focus({preventScroll: true})
      input.dispatchEvent(new Event('input', {bubbles: true}))
      if (refresh === 'submit') input.form?.requestSubmit()
      else if (refresh) document.querySelector<HTMLButtonElement>(refresh)?.click()
    })
  }
}
