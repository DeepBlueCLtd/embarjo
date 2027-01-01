# embarjo

**An offline desktop tool for exploring recorded underwater-vehicle sensor data.**
Scientists load a trip's recordings, replay and filter them, compare them with
climatology, mark what they find, and add their own analysis models in Python.

**Status:** pre-release. Built and tested on synthetic data only. Not yet used on real
data or by its intended users.

![The app showing a synthetic six-hour trip: temperature and its gradient over time, the vehicle's track on a map, and two fronts found by an example model](images/app-front-survey.png)

_Every value in this picture is synthetic._

## Try it

**[Open the app in your browser](https://deepbluecltd.github.io/embarjo/main/)**. There is
nothing to install and no account. It runs on three synthetic trips, entirely inside the
browser tab. Choose **Load data**, load a trip, then pick a stored layout such as
"Front survey".

Short of time? **[embarjo in ten minutes](presentation.md)** is a slide deck for managers,
analysts and scientists.

## What it does

| For an analyst | For a scientist |
|---|---|
| Import a trip from a folder of recorder files | Write a model as an ordinary Python file |
| See months of data at once, or every reading in a short window | Test it from the command line, through the same runner an import uses |
| Filter by any measured or derived value | Register it; its outputs appear as new parameters |
| Replay a trip on the timeline, map and table together | Have it mark features, such as fronts, as annotations |
| Compare measurements with climatology | Change it later: affected trips are flagged, never silently rebuilt |
| Annotate findings and export them | |

It is designed to run on one Windows laptop with no network connection and no installer.

## How you can check it

| Question | Where the answer is |
|---|---|
| What must it do? | [Requirements](srd.md), each with a priority and a source |
| Is each requirement tested? | [Release report](https://deepbluecltd.github.io/embarjo/main/report/): every requirement, its test evidence, and the gaps |
| Are its answers right? | Expected values are worked out separately from the software and compared ([verification strategy](vv-strategy.md), VV-15) |
| What stops a bad change? | Seven automated checks must pass before anything reaches the main branch ([quality plan](quality-plan.md), one page) |
| How is the project run? | [Project plan](project-plan.md), one page |
| Why is it built this way? | [Architecture](architecture.md) and the [decision records](decisions/) |
| Can I see it working inside? | [The real service running in a browser tab](https://deepbluecltd.github.io/embarjo/main/verify/), step by step |

## How it was built

The code, tests and documents were **drafted by an AI coding assistant, directed by the
project's owner, who reviews and merges each change**. People make the decisions: requirements, interfaces,
anything touching user data, and releases. What the AI may and may not do, and each
occasion a person checked its work, is recorded in
[AI contributions and human verification](ai-contributions.md).

## What is not done yet

- No analyst or scientist has used it. The priorities in the requirements are proposals.
- It has not been run on real recordings or on the laptops it is meant for.
- Changes are not yet required to be reviewed by a second person.
- No licence has been chosen. Until one is, all rights are reserved.

The [quality plan](quality-plan.md) lists each open gap and what would close it.

## For developers and maintainers

| If you want to | Start at |
|---|---|
| Get the code and run it | [Source repository and quick start](../README.md) |
| Understand the whole system quickly | [Two-page overview](overview.md), then the [architecture](architecture.md) |
| Know how changes are made and reviewed | [How we work](../CONTRIBUTING.md); the rules AI coding agents follow are in [AGENTS.md](../AGENTS.md) |
| Build against its interface | [API contract](api-contract.md) |
| Rebuild it without the source | [System specification](spec/README.md), written to stand alone |
| Use it | [Analyst guide](analyst-guide.md), [Scientist guide](scientist-guide.md), [Glossary](glossary.md) |
