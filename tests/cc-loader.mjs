/**
 * 把测试环境里的裸模块 `cc` 指向轻量替身，避免依赖 Cocos 引擎运行时。
 * 运行方式：node --import ./tests/cc-loader.mjs --test tests/rank.test.ts tests/revive.test.ts
 */
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cc') {
      return {
        url: new URL('./cc-stub.mjs', import.meta.url).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});
