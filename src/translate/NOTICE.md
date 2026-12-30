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

`start.js` (ours) starts their worker in the client, and `models.json` (ours, made by `tools/models.js`) lists the
language files Firefox itself uses (Mozilla's Remote Settings, the `translations-models` collection), with their sizes
and SHA-256 fingerprints. The language files themselves aren't part of the client: each one is downloaded from
Mozilla's file server (`firefox-settings-attachments.cdn.mozilla.net`) only when you ask for it (chat ⚙ → 🌐 Translate,
"This computer"), and is theirs, under their terms.

## The language spotter

Which language a chat line is in is told by **fastText**'s language identification (Facebook AI Research), as Firefox
used it. The files in `fasttext/`, unchanged:

| File | SHA-256 |
| --- | --- |
| `fasttext/fasttext_wasm.js` | `34dd65d4ac93ec22e0b639441f9aae467fc5faf9e09d17b3e287f32b53182ead` |
| `fasttext/fasttext_wasm.wasm` | `ef84129d43648c3f0bded0e7cc3cb03b8855f22c7a1ab9d5515474b62ff3110e` |
| `fasttext/lid.176.ftz` | `8f3472cfe8738a7b6099e8e999c3cbfae0dcd15696aac7d7738a8039db603e83` |

- `fasttext_wasm.js` is from Firefox's source (`toolkit/components/translations/fasttext/`, as it was at
  `62eb30b2013df25fab4cf5d382290ceaf746a89d`, just before Firefox moved to another spotter), and
  `fasttext_wasm.wasm` is the build that goes with it, from Mozilla's Remote Settings (`translations-wasm`,
  "fasttext-wasm" 1.0). Both are under the **MIT License** (`fasttext/LICENSE`); fastText's source:
  <https://github.com/facebookresearch/fastText>.
- `lid.176.ftz` is fastText's language identification model (from Mozilla's Remote Settings,
  `translations-identification-models`, the same file as <https://fasttext.cc/docs/en/language-identification.html>),
  under the **Creative Commons Attribution-Share-Alike 3.0** licence: <https://creativecommons.org/licenses/by-sa/3.0/>.

## Translating online

The client's default way to translate chat is online, through Google Translate (`online.js`): only lines the spotter
says are in another language are sent, to `translate.googleapis.com`, and nothing else is. Google's answers are
Google's, under its terms.
