import type { Group, Row } from '../model';

export interface EditorProps {
  root: Group;
  onChange: (root: Group) => void;
  rows: Row[];
}
