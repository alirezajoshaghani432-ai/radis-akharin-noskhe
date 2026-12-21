// Small shared logger for additive boot migrations (keeps server log greppable).
export const v4Log = [];
export function log4(msg) {
    v4Log.push(msg);
    console.log('[db] v4:', msg);
}
