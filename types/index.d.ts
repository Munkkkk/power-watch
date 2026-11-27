export type AlertRow = {
  id: string
  lines: string[]
}

export type View = {
  alerts: AlertRow[]
  failed: string[]
}

declare module 'claude-code' {
  interface PluginState {
    'power-watch': { view: View }
  }
}
