# 0003. Initial tool choices

**Status:** Accepted provisionally, 10 December 2026, by the implementing agent in
low-intervention mode (delivery plan §9.6). Awaits the owner's review; each choice sits
behind one module or one configuration file so it can be reversed.
**Decides:** the open choices in `docs/architecture.md` §7.

| Choice | Decision | Why | Reversal cost |
|---|---|---|---|
| Python type checker | **mypy, strict**, for `service/`, `helper/`, `launcher/`; scientists' model scripts checked with warnings only | Pure Python, runs offline in the embedded runtime, no Node needed on the Python side | Low: one config section |
| TypeScript unit-test runner | **Vitest** | Native to Vite; JUnit output for the matrix generator | Low |
| Contract-test language and runner | **TypeScript on Vitest**, one suite with two adapters: the mock's handler in-process, and HTTP for the real service | The mock is TypeScript, so in-process runs need no browser; HTTP reaches the Python service equally well | Medium: tests would be ported |
| Test-to-requirement citation format | Requirement IDs in square brackets in the test title, e.g. `test("[FR-06] quarantines unreadable rows")`; pytest uses the same tag in the test's docstring first line | One regular expression for every runner; visible in reports | Low: the generator parses one pattern |
| Client state management | **Zustand** with plain serialisable state | Small, no boilerplate; state stays plain data for undo, presets and Copy state | Medium |
| Docking panel library | **dockview** | React-native, any number of panels, serialisable layouts (presets) | Medium: one shell module |
| Arrow decoding in the client | **apache-arrow** (JS) | Reference implementation of Arrow IPC | Low |
| Synthetic trip generator | **One TypeScript generator** in `synth/`, used by the mock in the browser and from Node to write CSV folders for Python tests | One source of ground truth for planted features (D-12, V-04, D-13) | Medium |

## Consequences
- Python CI also installs Node, to generate synthetic trips.
- The contract suite imports the mock's request handler through its public entry point
  only, never its internals.
