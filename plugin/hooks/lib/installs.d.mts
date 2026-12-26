export type Package = { ecosystem: 'npm' | 'PyPI'; name: string; spec: string }
export type Install = { registries?: [string, string][]; dir: string; isProject: boolean; isRun: boolean; isUpdate?: boolean; isNewest?: boolean; program: string; packages: Package[] }
export type Malware = { ecosystem: 'npm' | 'PyPI'; name: string; version: string; id: string }
export type InstallIo = {
  bytes: (path: string) => Promise<Uint8Array | undefined>
  entries: (path: string) => Promise<{ name: string; kind: string }[]>
  exists: (path: string) => Promise<boolean>
  fetchJson: (url: string, body?: unknown) => Promise<{ status: number; body?: any }>
  fetchText: (url: string) => Promise<{ status: number; body?: string }>
  env?: (name: string) => Promise<string | undefined>
}
export function mayInstall(command: string): boolean
export function installsIn(command: string, cwd: string, home: string, isPowerShell?: boolean): Install[]
export function malwareInstalled(installs: Install[], io: InstallIo, home: string): Promise<{ malware: Malware[]; unread: string[]; unasked: string[]; isAllOwn: boolean; isWslUnread: boolean; isEnvUnread: boolean; error?: unknown }>
