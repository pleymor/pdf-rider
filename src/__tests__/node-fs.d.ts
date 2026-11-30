// The few Node APIs the tests use to read project files. Vitest runs the tests
// in Node, but the app itself has no Node types (tsconfig "types": vite/client).
declare module "node:fs" {
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function existsSync(path: string): boolean;
}
declare module "node:path" {
  export function resolve(...segments: string[]): string;
}
declare const __dirname: string;
