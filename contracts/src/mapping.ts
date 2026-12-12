/**
 * Parameter mapping file (SRD FR-17): CSV with a fixed header. Parsing and validation are
 * shared so the mock and the client report the same line-and-reason errors as the
 * service's validator (which follows the same rules in Python).
 */
import type { ParameterKind } from './types';

export interface MappingEntry {
  parameter: string;
  display_name: string;
  unit: string;
  kind: ParameterKind;
  climatology_variable: string | null;
  unit_conversion: string | null;
  definition: string;
}

export const MAPPING_HEADER = [
  'parameter',
  'display_name',
  'unit',
  'kind',
  'climatology_variable',
  'unit_conversion',
  'definition',
] as const;

const KINDS = new Set(['continuous', 'categorical', 'circular', 'text']);
const NAME = /^[a-z0-9]+(_[a-z0-9]+)*$/;

export interface MappingError {
  line: number;
  reason: string;
}

/** Split one CSV line, honouring double quotes. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

export function parseMapping(text: string): { entries: MappingEntry[]; errors: MappingError[] } {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const errors: MappingError[] = [];
  const entries: MappingEntry[] = [];
  const header = splitCsvLine(lines[0] ?? '');
  if (header.join(',') !== MAPPING_HEADER.join(',')) {
    errors.push({ line: 1, reason: `header must be ${MAPPING_HEADER.join(',')}` });
    return { entries, errors };
  }
  const seen = new Set<string>();
  lines.slice(1).forEach((raw, i) => {
    const line = i + 2;
    if (raw.trim() === '') return;
    const cells = splitCsvLine(raw);
    if (cells.length !== MAPPING_HEADER.length) {
      errors.push({
        line,
        reason: `expected ${MAPPING_HEADER.length} fields, found ${cells.length}`,
      });
      return;
    }
    const [parameter, display_name, unit, kind, clim, conv, definition] = cells as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    if (!NAME.test(parameter))
      errors.push({ line, reason: `parameter "${parameter}" does not follow the naming rule` });
    else if (seen.has(parameter))
      errors.push({ line, reason: `parameter "${parameter}" is listed twice` });
    else if (!KINDS.has(kind))
      errors.push({
        line,
        reason: `kind "${kind}" is not one of continuous, categorical, circular, text`,
      });
    else if (kind === 'continuous' && unit.trim() === '')
      errors.push({ line, reason: `continuous parameter "${parameter}" needs a unit` });
    else if (
      conv !== '' &&
      !/^[-+]?\d*\.?\d+(e[-+]?\d+)?\*x([-+]\d*\.?\d+)?$/i.test(conv.replace(/\s/g, ''))
    )
      errors.push({ line, reason: `unit conversion "${conv}" must look like a*x+b` });
    else {
      seen.add(parameter);
      entries.push({
        parameter,
        display_name,
        unit,
        kind: kind as ParameterKind,
        climatology_variable: clim || null,
        unit_conversion: conv || null,
        definition,
      });
    }
  });
  return { entries, errors };
}
