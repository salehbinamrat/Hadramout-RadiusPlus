declare module 'next/dist/compiled/busboy/index.js' {
  export default function busboy(options: {
    headers: { 'content-type': string }
    limits: Record<string, number>
  }): import('node:stream').Writable
}
