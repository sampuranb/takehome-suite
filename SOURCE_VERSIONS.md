# Source versions

This suite is a self-contained source snapshot so a normal GitHub ZIP download
works without submodules or follow-up clones.

| Component | Upstream | Snapshot base |
| --- | --- | --- |
| Orders and Settlements | <https://github.com/sampuranb/takehome-orders-and-settlements> | `1452a5db9b97043775b35fb226e0ba11b902af7c` |
| Plan vs Actual Tracker | <https://github.com/sampuranb/takehome-plan-vs-actual-tracker> | `dd05a301366fd4a05a0e2d336534774221fe3dde` |
| Multi-Rate Pricing Calculator | <https://github.com/sampuranb/takehome-multi-rate-pricing-calculator> | `125c194f92df77ab66a7dbc6827e66e44bfa6410` |

The Orders snapshot also contains the crate-level recursion limit required to
compile the redesigned Leptos hydration tree in an optimized WASM build. The
Tracker snapshot contains the current redirect-safety implementation and tests
from the production working tree. These suite-local changes are intentionally
recorded here because the corresponding upstream commits did not yet contain
them when the suite was assembled.

The shared Better Auth source was developed as part of this deployment and had
no separate upstream repository; its complete source and lockfile live under
`services/shared-auth/`.
