# embarjo in ten minutes

**A slide deck for managers, analysts and scientists.** On the project site, move with
the arrow keys or by swiping; print it to get one slide per page.

**An offline desktop tool for exploring recorded underwater-vehicle sensor data.**

**Status:** pre-release. Built and tested on synthetic data only. Not yet used on real
data or by its intended users.

---

## The need

After a trip, a vehicle's recorders hold months of readings, one row a second from each
sensor pack. Scientists need to:

- **load** a trip's recordings, and know what was left out and why
- **replay and explore** them: over time, on a map, as exact values
- **compare** what was measured with climatology
- **mark** what they find, and export it
- **add their own analysis models**, without waiting for a software developer

All of it on one laptop, with no network connection.

---

## What embarjo is

```mermaid
flowchart LR
  F["Recorder files<br/>one folder per trip"] --> I["Import"]
  C["Climatology"] --> I
  M["Scientists' models<br/>ordinary Python files"] --> I
  I --> D["Dataset<br/>one per trip"]
  D --> P["Panels: timeline, scatter plot, map,<br/>table, statistics, annotations"]
  P --> X["Annotations and exports"]
```

- Runs on **one Windows laptop**: no network, no installer, no account.
- Importing a trip builds its **dataset**; analysis then reads the dataset, not the files.
- Models run **only** during a build, so derived values do not change while you explore.

---

## For an analyst: one trip, several linked views

![The app showing a synthetic six-hour trip: temperature and its gradient over time, the vehicle's track on a map, and two fronts found by an example model](images/app-front-survey.png)

_Every value in this picture is synthetic._ Time, map and table move together. A stored
layout, here "Front survey", opens a ready-made analysis.

---

## For an analyst: loading a trip

![The Datasets screen listing three synthetic trips with their state, length, sensor packs and size, and the details of one of them](images/app-datasets.png)

_Every value in this picture is synthetic._ Preview a folder of recorder files, then
import it. Bad rows are **set aside and reported**, and a trip whose models have since
changed is **flagged as stale**: nothing is silently patched or rebuilt.

---

## For an analyst: measured against climatology

![The app comparing a synthetic trip's measured temperature with climatology: three timeline lanes for measured, climatology and anomaly, a scatter plot, the track on a map and a table of exact values](images/app-climatology.png)

_Every value in this picture is synthetic._ Filter by any measured or derived value, see
months at once or every reading in a short window, then annotate and export.

---

## For a scientist: your own models

| Step | What you do |
|---|---|
| Write | A model is an ordinary Python file |
| Test | Run it from the command line, through the same runner an import uses |
| Register | Its outputs appear to analysts as new parameters |
| Mark | It can mark features, such as fronts, as annotations |
| Change | Later versions flag the affected trips; nothing is silently rebuilt |

Each model has a short document saying what it claims and how that was checked:
[model documents](models/README.md). The [scientist guide](scientist-guide.md) walks
through the steps.

---

## Can its answers be trusted?

| Question | Where the answer is |
|---|---|
| What must it do? | [Requirements](srd.md), each with a priority and a source |
| Is each requirement tested? | [Release report](https://deepbluecltd.github.io/embarjo/main/report/): every requirement, its test evidence, and the gaps |
| Are its answers right? | Expected values are worked out separately from the software, then compared ([verification strategy](vv-strategy.md)) |
| What stops a bad change? | Seven automated checks must pass before anything reaches the main branch ([quality plan](quality-plan.md)) |
| Can I watch it work inside? | [The real service running in a browser tab](https://deepbluecltd.github.io/embarjo/main/verify/), step by step |

---

## How it was built

The code, tests and documents were **drafted by an AI coding assistant, directed by the
project's owner, who reviews and merges each change**.

- People make the decisions: requirements, interfaces, anything touching user data, and
  releases.
- What the AI may and may not do, and each occasion a person checked its work, is
  recorded in [AI contributions and human verification](ai-contributions.md).
- A [system specification](spec/README.md) describes the behaviour well enough to
  rebuild it without the source.

---

## What is not done yet

- No analyst or scientist has used it. The priorities in the requirements are proposals.
- It has not been run on real recordings or on the laptops it is meant for.
- Changes are not yet required to be reviewed by a second person.
- No licence has been chosen. Until one is, all rights are reserved.

The [quality plan](quality-plan.md) lists each open gap and what would close it.

---

## What comes next

| Stage | State |
|---|---|
| First build on synthetic data | Done, December 2026 |
| Requirements confirmed | Under way |
| Real files and a reference laptop | Waiting on others |
| Use by analysts and scientists | Not started |
| First release | Not started |

No dates are set: they depend on real files, a laptop and people's time
([project plan](project-plan.md)).

---

## Try it now

**[Open the app in your browser](https://deepbluecltd.github.io/embarjo/main/)**

Nothing to install and no account. It runs on three synthetic trips, entirely inside the
browser tab. Choose **Load data**, load a trip, then pick a stored layout such as
"Front survey".

Then: the [analyst guide](analyst-guide.md), the [scientist guide](scientist-guide.md),
or the [welcome page](welcome.md) for everything else.
