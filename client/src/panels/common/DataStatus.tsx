/** The line under a data panel's header: resolution, row count and filter mode (FR-31, FR-32). */
import type { ContextData } from '../../data/dataLayer';
import { SUMMARY_FILTER_WARNING } from '../../data/dataLayer';
import { resolutionLabel } from './series';

export function DataStatus({ data, tour }: { data: ContextData | null; tour?: string }) {
  return (
    <>
      <div className="plot-status muted small" data-tour={tour}>
        {data ? resolutionLabel(data.collection, data.bucketSeconds) : ''}
        {data?.result
          ? ` · ${data.result.columns.length.toLocaleString()} ${data.collection === 'observations' ? 'rows' : 'buckets'}`
          : ''}
        {data?.result?.filterMode === 'exact' && data.collection !== 'observations'
          ? ' · exact filter'
          : ''}
        {data?.loading ? ' · loading…' : ''}
        {data?.error ? ` · ${data.error}` : ''}
      </div>
      {data?.overInclusive && (
        <p className="filter-warning small" role="note">
          ⚠ {SUMMARY_FILTER_WARNING}
        </p>
      )}
    </>
  );
}
