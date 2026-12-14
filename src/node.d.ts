// The few Node APIs the worker uses, so type-checking needs no @types/node install.
declare module 'node:fs/promises' {
  type Dirent = { name: string; isFile(): boolean; isDirectory(): boolean }
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function writeFile(path: string, data: string): Promise<void>
  export function mkdir(path: string, options: { recursive: true }): Promise<string | undefined>
  export function mkdtemp(prefix: string): Promise<string>
  export function rm(path: string, options: { recursive: true; force: true }): Promise<void>
  export function stat(path: string): Promise<{ mtimeMs: number }>
}
declare module 'node:path' {
  export const sep: string
  export function join(...parts: string[]): string
  export function relative(from: string, to: string): string
}
declare module 'node:os' {
  export function tmpdir(): string
}
