import type { TourStep } from '../tours/tour';

/** The app-wide tour (FR-40): starts the first time the app opens; restart from the menu. */
export const APP_TOUR: TourStep[] = [
  {
    target: 'app-header',
    title: 'Welcome',
    body: 'This app replays and explores recorded UUV trips. This short tour shows the main areas. It does not need any data. The top bar holds what belongs to the whole session: the layout, undo, adding panels, annotations and status.',
  },
  {
    target: 'app-contexts',
    title: 'Contexts',
    body: 'A context holds a dataset, a run, a time window, filters and a selection. Each has one card here with all of them together. Panels follow one context and wear its colour as a frame. Add a second context to compare.',
  },
  {
    target: 'app-import',
    title: 'Load data',
    body: 'Open the Datasets browser: every dataset with its state (loaded or not, current, stale, building, failed). Load one to make it available to contexts. Importing a new trip folder, rebuilding and deleting are there too.',
  },
  {
    target: 'app-filters',
    title: 'Filters',
    body: 'Each context lists its own filter chips. Use + Filter to build one, with groups in brackets for mixed AND/OR; edit a chip with its pencil or a double-click, remove it with ×, untick it to switch it off. Range sliders give quick filters by a parameter\u2019s range. Excluded data is masked: lines never join across it.',
  },
  {
    target: 'app-timebar',
    title: 'Time window and replay',
    body: 'Time is the window, not a filter. Each context has a lane: drag its window, turn the wheel anywhere to pan it, Ctrl+wheel to zoom or Shift+wheel to move the current time, and drag the red marker to move the current time. Or type times and pick a saved data-of-interest record on its card. Replay is shared by every context, so its controls appear once.',
  },
  {
    target: 'app-dock',
    title: 'Panels',
    body: 'Timelines, scatter plots, maps, data tables, annotations, sliders and statistics appear here. Drag tabs to dock panels anywhere. A panel\u2019s frame shows its context; its settings fold away behind Settings. With no panels open, this area offers every panel type and the stored layouts.',
  },
  {
    target: 'app-add-panel',
    title: 'Add panel',
    body: 'Add any number of each panel type from here. New panels follow Context A; change that with the context name on the panel\u2019s frame.',
  },
  {
    target: 'app-presets',
    title: 'Layouts',
    body: 'A stored layout bundles panels, parameters, filters and contexts for a repeated task. Save your own with "Save as".',
  },
  {
    target: 'app-footer',
    title: 'Status footer',
    body: 'Always shows version, dataset, window, context, preset and time zone. It changes colour when something needs you (a new dataset, a failed import, a build awaiting keep or discard); click it for the status panel.',
  },
  {
    target: 'app-help',
    title: 'Menu',
    body: 'Time zone, theme, the guide, keyboard shortcuts and this tour are in the menu. Each panel also has its own short tour behind its ? button.',
  },
];
