// Stage 11e (B): lets the art tools import the client's TypeScript modules
// (src/client/proxy/*.ts) straight from Node, which strips the types itself:
// an extensionless relative import that fails is retried with `.ts`.
import { register } from 'node:module';

process.removeAllListeners('warning');
process.on('warning', (w) => { if (w.name !== 'ExperimentalWarning') console.warn(w); });

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) {
    if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[mc]?[jt]s$/.test(spec)) return next(spec + '.ts', ctx);
    throw e;
  }
}`));
