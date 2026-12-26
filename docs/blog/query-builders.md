# Five ways to build a query

*Blog, December 2026. A query lab for the Filter Builder (SRD FR-32), with five working
designs over one query. All data in it is synthetic.*

> **Outcome:** the owner chose **chips**, extended to nested groups (decision record
> `docs/decisions/0005-filter-builder-chips.md`). The lab below is the retained preview of
> the pull request that built it, so the other four can still be tried. Its code was
> removed from the main branch on 26 December 2026; commit `82acf21` is the last that
> holds it.

embarjo's Filter Builder shows the current query as a row of chips, and builds each chip in
a popup. It works, but it has two known limits: a chip can hold only one level of AND or OR
(no nesting), and a crowded row of chips wraps. Before changing it, we looked at how other
SQL and CQL query builders handle the same problem, picked the five design families that
kept coming up, and built each of them over the same query, so they can be compared side
by side.

<iframe class="demo" title="Query lab" loading="lazy" src="https://deepbluecltd.github.io/embarjo/pr-10/querylab.html?ui=chips&amp;q=3"></iframe>

[Open the query lab on its own page](https://deepbluecltd.github.io/embarjo/pr-10/querylab.html).
Pick an example at the top, then switch between the five designs. The dot on each tab says
whether that design can show the current query (green), can show it with a caveat (amber),
or cannot show it at all (red). The panel on the right shows the same query as CQL2 text,
CQL2-JSON and SQL, and how many of 2,400 synthetic rows it matches.

## SQL and CQL2: one problem

Here "CQL" means OGC **CQL2**, the filter language of embarjo's API
(`docs/api-contract.md`), not the Cassandra or Google languages of similar names. For a
query builder, CQL2 and an SQL `WHERE` clause are nearly the same language:

| | CQL2 text | SQL |
|---|---|---|
| Comparison | `depth > 150` | `"depth" > 150` |
| Range, list, pattern | `BETWEEN`, `IN`, `LIKE` | the same |
| Missing values | `salinity IS NULL` | the same, with the same three-valued logic |
| Logic | `AND`, `OR`, `NOT`, brackets | the same |
| Extras | spatial (`S_INTERSECTS`) and temporal (`T_DURING`) operators; a JSON encoding | joins, functions, vendor dialects |

So almost everything learnt from SQL builders applies to CQL2 builders. The lab renders
every query both ways, and the difference is just quoted identifiers. One trap is common to
both: `salinity > 34` is neither true nor false where salinity is missing, and
`NOT (salinity > 34)` does not match those rows either. The lab follows the SQL rule.
Building it turned up a difference: embarjo's mock and service evaluators then treated
a comparison with a missing value as false, so `NOT (salinity > 34)` *did* match rows with
no salinity. The owner has since settled this as three-valued, like SQL, and both
evaluators now follow it (open question OQ-01 in the system specification).

## What the prior work says

We surveyed open-source builder libraries, query bars in analysis tools, and the research
literature. Five findings shaped the lab:

1. **Most builders are trees of rule groups.** jQuery QueryBuilder, react-querybuilder,
   react-awesome-query-builder, Syncfusion and DevExtreme all nest groups, each with one
   AND/OR, and export to SQL, MongoDB, JsonLogic and others
   ([comparison](https://react-querybuilder.js.org/docs/tips/comparison)). Simpler
   tools stay flat: MUI's data grid filter has a single AND/OR for the whole list.
2. **Two ways to say the same thing confuse people.** Kibana had a query bar and a filter
   bar that did the same job. Its designers found this confusing and made the query bar
   the one source of truth, with filter controls that edit it
   ([Elastic](https://www.elastic.co/blog/building-a-better-search-experience-in-kibana)).
   Lesson for us: one query model, several views of it, never separate filter systems.
3. **Views differ in what they can say.** Jira's basic search translates to its query
   language (JQL) and back, but a JQL query with OR, NOT, empty checks or `>` cannot go
   back to basic ([Atlassian](https://confluence.atlassian.com/jirasoftware/basic-searching-1528533146.html)).
   Any multi-view design must say when a view can't show the query, and not silently
   simplify it. The lab's tab dots do this.
4. **Direct manipulation has a ceiling.** Shneiderman's dynamic queries (sliders and
   buttons with results updating within about 100 ms) are fast and easy to learn, but can
   express only "conjunctions of disjunctions, plus range queries"
   ([Shneiderman 1994](https://www.cs.umd.edu/~ben/papers/Shneiderman1994Dynamic.pdf)).
   The line ran from HomeFinder to Spotfire
   ([HCIL](https://www.cs.umd.edu/projects/hcil/spotfire)).
5. **Boolean logic is hard for people, whichever syntax is used.** That is why Young and
   Shneiderman's filter/flow model (1993) draws AND as filters in series and OR as
   parallel pipes, with the flow shrinking as rows are removed: it replaces the words
   with a picture of the water.

## The five designs

Each one is traceable to prior art, and each has a cost.

### 1. Chips

*After Kibana's filter pills, GitHub and Linear filter chips, and embarjo today.* One chip
per condition on a single line; tap to edit in a small card. In the lab, a group is one
chip drawn as a bracketed mini-row, such as `( Sensor = Sonar AND Depth > 150 )`; tap it
to open the group and edit its chips, one level at a time. A group inside a group stays
folded as `(…2)`.

- **Good:** the most compact view of a query; easy to scan, toggle and remove; fits a
  toolbar; good on touch.
- **Bad:** only one combinator per row, so mixed logic needs groups. A group inside a
  group chip is folded away, so deep queries are only partly visible. Opening a group to
  edit it loses sight of the rest of the query. Rows wrap when busy.
- **Verdict:** the best *summary* of a query. A poor editor for anything nested.

### 2. Rule groups

*After jQuery QueryBuilder, react-querybuilder and Apple's smart playlists.* Each group is
a box with its own AND/OR toggle, NOT, and "+ Rule" and "+ Group" buttons.

- **Good:** shows any query in full, at any depth. The familiar standard, so people have
  met it before; it maps one-to-one onto CQL2-JSON.
- **Bad:** takes the most space: three levels deep fills an iPad screen. Every group
  repeats its controls. People still have to understand that "any of" in an inner box
  is OR, so the Boolean logic is only moved, not removed.
- **Verdict:** the safe choice for the popup editor. It solves the nesting limit with no
  new ideas, at a cost in space.

### 3. Typed query

*After Kibana KQL, Jira JQL, GitHub search and GeoServer's CQL/ECQL box.* The query is
typed as CQL2 text, highlighted as you type, with suggestions for the next field,
operator or value, and errors pointed at the place.

- **Good:** fastest for experts, most compact, any depth, and easy to paste, share and
  keep in notes. What you see is exactly what the API receives.
- **Bad:** a blank box gives beginners nothing to start from; the suggestions help, but
  learning the syntax is still a cost. Typing on an iPad's on-screen keyboard is slow, and
  some mobile keyboards fight overlay highlighting. A half-typed query is invalid, so the
  results stay on the last valid one, which can mislead.
- **Verdict:** an expert mode beside a visual editor, sharing one model, as Kibana and
  Jira both do. Not a replacement.

### 4. Filter/flow

*After Young and Shneiderman (1993).* Rows flow from "All rows" to "Matches". Filters in
series are AND, parallel branches are OR, and a red NOT frame passes what its contents stop.
Each pipe is drawn as thick as the rows still in it, with the count below.

- **Good:** the only design that shows *why* rows drop out: you see which filter removes
  most of them. AND and OR become pictures rather than words, which helps people who are
  unsure about Boolean logic.
- **Bad:** wide. Three levels deep needs side-scrolling on an iPad. Editing is slower
  than in the other designs (select, then act), and NOT within a flow is still abstract.
  Not a familiar pattern, so it needs explaining. Accessibility is the hardest of the five.
- **Verdict:** a strong *explainer*, and possibly a read-only "where did my rows go?" view.
  Probably not the main editor.

### 5. Facets

*After dynamic queries, HomeFinder and Spotfire; embarjo's slider panel (FR-33) is one.* A
range slider or a set of toggles per field. Each histogram shows the rows the other facets
let through, so you can see what a move would do before making it.

- **Good:** the fastest way to explore; no syntax and no logic to learn; excellent on
  touch; immediate feedback.
- **Bad:** can't express OR between fields, NOT, nesting, empty checks or the same field
  twice. In the lab, three of the five examples cannot be shown at all. It also takes a
  panel per field, which doesn't scale to many parameters.
- **Verdict:** keep for exploration, as FR-33 already does, and be honest when a query
  outgrows it.

### Side by side

| | Chips | Rule groups | Typed query | Filter/flow | Facets |
|---|---|---|---|---|---|
| Can show any query | yes, one level at a time | **yes** | **yes** | yes, but wide | no |
| Space used | **least** | most | **least** | a lot | a lot |
| Easy for beginners | good | fair | poor | good once explained | **best** |
| Fast for experts | fair | fair | **best** | poor | good for ranges |
| On an iPad | good | fair | poor (typing) | fair (scrolling) | **best** |
| Shows why rows drop out | no | no | no | **yes** | partly (histograms) |
| Effort to build well | low | medium | high (parser, completion) | high | medium |

### Considered and not built

- **Query by Example** (Zloof, 1977; Microsoft Access's design grid): rows are OR, columns
  are AND. Expressive for flat queries, but needs a wide grid and doesn't suit touch.
- **Blocks** (Blockly): expressive, but bulky, and reads as a toy to analysts.
- **Sentence builders** ("Show rows where depth is more than 100…"): a friendly variant of
  rule groups, with the same nesting problem.
- **Natural language turned into a query by a language model:** ruled out because embarjo
  runs offline, and its results could not be checked against the query people meant
  without one of the views above anyway.

## What embarjo chose

The post first recommended a mix: chips as the summary, rule groups in the popup, typed
CQL2 as an expert mode and filter/flow as an explainer. The owner chose a simpler path:
**chips throughout**, as the lab's chips design draws them:

- a group is one chip, drawn as a bracketed row of its conditions;
- tapping a group opens its own line of chips, one level at a time.

The choice keeps the most compact view, which works well on touch and is what analysts
already know, and removes the one-level limit. It accepts the costs listed under
design 1. The facets of the slider panel (FR-33) stay as they are. Rule groups, typed
query and filter/flow are not adopted. Decision record
`docs/decisions/0005-filter-builder-chips.md` has the details. The app's Filter Builder
now works this way. Its popup edits the filter as chips, and a group opens one level at a
time.

## How the lab works, and its limits

The lab was a third page of the client build, with no backend (to read its code, check
out commit `82acf21` and look for `querylab` under the client's sources). All five
designs edit one query tree; their rules reuse
the Filter Builder's operators and checks from `client/src/shell/filterQuery.ts`. The tree
renders to CQL2 text, CQL2-JSON and SQL, and the text parser reads it back; a test checks
that every example survives the round trip.

Its limits, so the comparison is read fairly:

- It has no spatial or temporal operators, no undo and no keyboard shortcuts beyond the
  typed query's.
- The chips' edit card sits below the row rather than next to the chip.
- The facet sliders' two handles can overlap at the same value.
- Accessibility has not been audited, and none of the designs has been tried by an analyst.
- The 2,400 rows are synthetic, generated in the browser with a fixed seed.

## References

- [react-querybuilder: comparison with other libraries](https://react-querybuilder.js.org/docs/tips/comparison)
- [jQuery QueryBuilder](https://querybuilder.js.org/)
- [react-awesome-query-builder](https://github.com/ukrbublik/react-awesome-query-builder)
- [Elastic: Building a better search experience in Kibana](https://www.elastic.co/blog/building-a-better-search-experience-in-kibana)
- [Atlassian: Jira basic searching](https://confluence.atlassian.com/jirasoftware/basic-searching-1528533146.html)
- [Shneiderman, Dynamic queries for visual information seeking (1994)](https://www.cs.umd.edu/~ben/papers/Shneiderman1994Dynamic.pdf)
- [Williamson and Shneiderman, The dynamic HomeFinder (1992)](https://www.cs.umd.edu/users/ben/papers/Williamson1992dynamic.pdf)
- [HCIL: Dynamic queries, starfield displays, and the path to Spotfire](https://www.cs.umd.edu/projects/hcil/spotfire)
- Young and Shneiderman, A graphical filter/flow representation of Boolean queries, JASIS 44(6), 1993
- Zloof, Query-by-Example: a data base language, IBM Systems Journal 16(4), 1977
- [OGC CQL2 standard](https://docs.ogc.org/is/21-065r2/21-065r2.html)
- [GeoServer: CQL and ECQL filtering](https://geoserver.org/tutorials/2024/11/11/geospatial-techno.html)
