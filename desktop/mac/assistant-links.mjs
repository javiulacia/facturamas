// Only static navigation is exposed. Never forward a URL, query or fragment to React.
const commands = new Map([
  ['facturamas://assistant', 'assistant'],
  ['facturamas://assistant/invoice', 'assistant-invoice'],
  ['facturamas://assistant/budget', 'assistant-budget'],
  ['facturamas://assistant/query', 'assistant-query'],
])

export function createAssistantLinks({ app, activate, current, origin }) {
  let pending
  let ready

  function flush() {
    const contents = current()
    if (!pending || !contents || contents !== ready || contents.isDestroyed()) return
    if (!contents.getURL().startsWith(origin + '/')) return
    const { command, expires } = pending
    pending = undefined
    if (Date.now() < expires) contents.send('facturamas:command', command)
  }

  // Register before app.whenReady() so cold starts also work. Queue only the latest link.
  app.on('open-url', (event, url) => {
    event.preventDefault()
    const command = commands.get(url)
    if (!command) return
    pending = { command, expires: Date.now() + 120_000 }
    if (app.isReady()) void activate()
    flush()
  })

  function attach(contents) {
    contents.ipc.on('assistant:workspace', (event, active) => {
      if (contents.isDestroyed() || event.senderFrame !== contents.mainFrame) return
      if (!contents.getURL().startsWith(origin + '/')) return
      ready = active === true ? contents : undefined
      flush()
    })
    contents.on('did-start-navigation', details => {
      if (ready === contents && details.isMainFrame && !details.isSameDocument) ready = undefined
    })
    contents.once('destroyed', () => { if (ready === contents) ready = undefined })
  }

  return { attach, flush }
}
