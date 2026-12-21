/**
 * 单元测试用 `cc` 模块替身：只实现被测代码依赖的 sys.localStorage。
 * 由 tests/cc-loader.mjs 在解析裸模块 `cc` 时重定向到这里。
 */
const store = new Map();

export const sys = {
  localStorage: {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  },
};
