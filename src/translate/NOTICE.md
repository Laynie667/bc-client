# The chat translator

The BC Client translates chat with the **Bergamot translator**, the engine behind Firefox's own offline translations,
made by the Bergamot project (the University of Edinburgh, Charles University in Prague, the University of Sheffield,
the University of Tartu and Mozilla).

The three files in `engine/` are from the npm package `@browsermt/bergamot-translator` **0.4.9**, unchanged:

| File | SHA-256 |
| --- | --- |
| `translator-worker.js` | `90257af9ee0758983501bdce77ca7ec168cd7360d4689298c20a81b0251d6b62` |
| `bergamot-translator-worker.js` | `748b2418418a2ffc6e70721aeb10098d8e6fb589ea156b91f4ae8bc3490d8f7a` |
| `bergamot-translator-worker.wasm` | `95a2b58dd6773bf1b3f345d71f9149928b9f75f4ec9c9064c0b3e42c298671b2` |

They are covered by the **Mozilla Public License 2.0**: <https://mozilla.org/MPL/2.0/>.
Their source code, including what `bergamot-translator-worker.wasm` is built from:
<https://github.com/browsermt/bergamot-translator> (the npm package: <https://www.npmjs.com/package/@browsermt/bergamot-translator>).

`start.js` (ours) starts their worker in the client, and `models.json` (ours) lists the language files from the
Bergamot project's own list, with their sizes and SHA-256 fingerprints. The language files themselves aren't part of
the client: each one is downloaded from the Bergamot project only when you ask for it (chat ⚙ → 🌐 Translate), and is
theirs, under their terms.
