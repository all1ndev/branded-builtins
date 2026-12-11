# branded-types

**Nominal types for the built-in APIs you already use.**

[![test](https://github.com/all1ndev/branded-types/actions/workflows/test.yml/badge.svg)](https://github.com/all1ndev/branded-types/actions/workflows/test.yml)
[![license](https://img.shields.io/github/license/all1ndev/branded-types)](LICENSE)

To TypeScript, `path.resolve()`, `Date.now()` and `performance.now()` return a plain `string` or `number`, so nothing stops you from mixing them up. These packages make JavaScript, DOM and Node.js built-ins return **branded types** instead, so those mix-ups become compile errors. They ship no runtime code.

| Package                                                  | What                                                                                                           |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [`@branded-types/builtins`](packages/builtins/README.md) | The brand types                                                                                                |
| [`@branded-types/lib-*`](packages/lib-es5/README.md)     | Copies of TypeScript's lib files with the ES and DOM brands written in place, installed as `@typescript/lib-*` |
| [`@branded-types/node`](packages/node/README.md)         | A copy of `@types/node` with the Node.js brands written in place, installed as `@types/node`                   |

Start with the [`@branded-types/builtins` README](packages/builtins/README.md) for setup, and see [API.md](packages/builtins/API.md) for every branded API. [CONTRIBUTING.md](CONTRIBUTING.md) explains how the repo works.

## License

[MIT](LICENSE)
