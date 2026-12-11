# branded-builtins

**Nominal types for the built-in APIs you already use.**

[![test](https://github.com/all1ndev/branded-builtins/actions/workflows/test.yml/badge.svg)](https://github.com/all1ndev/branded-builtins/actions/workflows/test.yml)
[![license](https://img.shields.io/github/license/all1ndev/branded-builtins)](LICENSE)

To TypeScript, `path.resolve()`, `Date.now()` and `performance.now()` return a plain `string` or `number`, so nothing stops you from mixing them up. These packages make JavaScript, DOM and Node.js built-ins return **branded types** instead, so those mix-ups become compile errors. They ship no runtime code.

| Package                                                                 | What                                                                                                           |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [`@all1ndev/branded-builtins`](packages/branded-builtins/README.md)     | The brand types                                                                                                |
| [`@all1ndev/branded-lib-*`](packages/branded-lib-es5/README.md)         | Copies of TypeScript's lib files with the ES and DOM brands written in place, installed as `@typescript/lib-*` |
| [`@all1ndev/branded-types-node`](packages/branded-types-node/README.md) | A copy of `@types/node` with the Node.js brands written in place, installed as `@types/node`                   |

Start with the [`@all1ndev/branded-builtins` README](packages/branded-builtins/README.md) for setup, and see [API.md](packages/branded-builtins/API.md) for every branded API. [CONTRIBUTING.md](CONTRIBUTING.md) explains how the repo works.

## License

[MIT](LICENSE)
