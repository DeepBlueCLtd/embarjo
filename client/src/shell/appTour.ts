import type { TourStep } from '../tours/tour';

/** The app-wide tour (FR-40): starts the first time the app opens; restart from Help. */
export const APP_TOUR: TourStep[] = [
  {
    target: 'app-header',
    title: 'Welcome',
    body: 'This app replays and explores recorded UUV trips. This short tour shows the main areas. It does not need any data.',
  },
  {
    target: 'app-contexts',
    title: 'Contexts',
    body: 'A context holds a dataset, a time window, filters and a selection. Panels follow one context, shown by its colour badge. Add a second context to compare.',
  },
  {
    target: 'app-filters',
    title: 'Filter Builder',
    body: 'The current query is a line of chips, each coloured by its context. Use + Filter to build one, with groups in brackets for mixed AND/OR; edit a chip with its pencil or a double-click, remove it with ×, untick it to switch it off. Excluded data is masked: lines never join across it.',
  },
  {
    target: 'app-timebar',
    title: 'Time window and replay',
    body: 'Time is the window, not a filter. Drag or zoom the slider, type times, or pick a saved data-of-interest record. Replay controls sit on the slider.',
  },
  {
    target: 'app-dock',
    title: 'Panels',
    body: 'Plots, map, data table, annotations, parameter sliders and statistics appear here. Drag tabs to dock panels anywhere. With no panels open, this area offers every panel type and the stored layouts.',
  },
  {
    target: 'app-add-panel',
    title: 'Add panel',
    body: 'Add any number of each panel type from here. New panels follow Context A; change that with the colour badge on the panel.',
  },
  {
    target: 'app-presets',
    title: 'Presets',
    body: 'Presets bundle a layout, panels, parameters, filters and contexts for a repeated task. Save your own with "Save as".',
  },
  {
    target: 'app-import',
    title: 'Import a trip',
    body: 'Import a trip folder from this PC. The app previews files, gaps and quarantined rows before anything is imported.',
  },
  {
    target: 'app-footer',
    title: 'Status footer',
    body: 'Always shows version, dataset, window, context, preset and time zone. It changes colour when something needs you (a new dataset, a failed import, a build awaiting keep or discard); click it for the status panel.',
  },
  {
    target: 'app-help',
    title: 'Help',
    body: 'Open the guide, keyboard shortcuts and this tour again from Help. Each panel also has its own short tour behind its ? button.',
  },
];
