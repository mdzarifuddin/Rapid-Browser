declare global { interface Window { rapid: { call(name: string, ...a: unknown[]): Promise<any>; on(cb: (event: string, ...a: any[]) => void): () => void } } }
export const call = <T = any>(name: string, ...a: unknown[]): Promise<T> => window.rapid.call(name, ...a)
export const on = (cb: (event: string, ...a: any[]) => void) => window.rapid.on(cb)
export const errorText = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
export const needsPin = (e: unknown) => errorText(e).includes('PIN_REQUIRED')
export const hostOf = (u: string) => { try { return new URL(u).hostname } catch { return '' } }
