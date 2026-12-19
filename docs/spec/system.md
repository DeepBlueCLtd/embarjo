# The system

embarjo is an offline, single-user desktop application for analysing recorded trips. A
browser client talks to a local service over HTTP; the service reads trip data that an
import step has prepared. Nothing reaches the network beyond the local machine.

```mermaid
flowchart LR
  user([Analyst]) --> client
  subgraph client [Browser client]
    panels[Panels: plot, map, table, …]
    fb[Filter Builder]:::spec
    dl[Data layer]
  end
  subgraph service [Local service, 127.0.0.1 only]
    api[OGC-style HTTP API]
    eval[Filter evaluation]:::spec
    store[(Prepared trip data and overview levels)]
    jobs[Job queue and build worker]
    models[Model runner]
  end
  cli[Command-line tool] -- registry, mapping, climatology --> api
  jobs --> models --> store
  fb -- filter chips --> dl
  panels -- needs --> dl
  dl -- one query at a time --> api
  api --> eval --> store
  classDef spec fill:#dff3e4,stroke:#2e7d4f
```

Every part is specified; the green ones were the pilot. The [index](README.md) lists the
slices. The HTTP API follows OGC API – Features (with Part 3
filtering in CQL2-JSON) for data, and OGC API – Processes for long-running jobs. A
browser-only mock implements the same API so the client can run without the service; it
must behave identically.

## Cross-cutting rules

- **SYS-01 [Required]** Times are UTC in storage and on the wire.
- **SYS-02 [Required]** The client sends one data query at a time and talks to the service
  only through the HTTP API.
- **SYS-03 [Required]** The service answers only requests addressed to the local machine.
- **SYS-04 [Required]** Errors are JSON with an HTTP status and a short `code` (such as
  `InvalidFilter`) and a human `description`.
- **SYS-05 [Required]** Nothing is silently changed: data that cannot be used is reported,
  not patched.
- **SYS-06 [Required]** The service can be started with an optional
  [verification extension](verification/README.md): trace events and read-only inspect
  routes. It is off by default and no other part of the system depends on it.
