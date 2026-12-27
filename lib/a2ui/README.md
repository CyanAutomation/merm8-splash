# Splash A2UI boundary

Splash accepts the A2UI v1.0 `createSurface` wire shape produced by Merm8 and renders a small read-only subset with React. It does not implement the full A2UI runtime. The official Basic Catalog JSON and its license stay in this directory as compatibility references; runtime validation does not load the catalog through a schema library.

## Supported input

- Exactly one v1.0 `createSurface` message, using the fixed `diagramReview` surface ID and official Basic Catalog ID. `sendDataModel` may be omitted or `false`.
- `Card`, `Column`, `Divider`, `Icon`, `List`, `Row`, and `Text`, with only the fields Splash renders. Static layout child arrays must be nonempty. Child references must form one rooted tree with unique IDs and references, no missing nodes, cycles, multiple parents, or unreachable components.
- Text is a literal string or a single `@path` into `summary`, `semantic`, `issues`, or `presentation`. The renderer does not evaluate A2UI function calls, actions, dynamic list templates, HTML, or custom catalogs.
- Presentation order is `summary-first`, `checks-first`, or `clarity-first`; density is `concise` or `detailed`. Missing A2UI remains valid for older Merm8 endpoints.

## Bounds

| Input | Limit |
| --- | ---: |
| Messages per response | 1 |
| UTF-8 message size | 32,000 bytes |
| Components per surface | 64 |
| Component tree depth | 8 |
| Data model size | 16,000 bytes |
| Data model nesting | 6 levels |
| Data string length | 2,500 characters |
| Items in a data array | 32 |
| Data key length | 64 characters |

Validation runs before rendering. React renders text as text, icon names are allowlisted, and no inline styles or executable expressions are generated.

## Dependency choice and upgrade path

`@a2ui/web_core` is not a Splash runtime dependency. The 0.18.0 and 0.19.1 releases resolve Zod 3.25.76, which is affected by [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5). Release 0.19.0 declared Zod 4 while code still inspected Zod 3 internals, breaking data binding and topology behavior; upstream tracked the binding regression in [#4941](https://github.com/a2ui-project/a2ui/issues/4941) and restored the Zod 3 range in [#4942](https://github.com/a2ui-project/a2ui/pull/4942). That restoration leaves the vulnerable Zod 3 dependency in place.

Reassess the upstream package after [#4884](https://github.com/a2ui-project/a2ui/pull/4884) lands and a release moves its internals to `zod/v4`. Before adopting it, verify the actual release graph has no affected Zod copy, then retain the independent binding, topology, malformed-input, renderer, CSP, and semantic-response tests here. Do not add an override or compatibility shim without validating its real execution path.
