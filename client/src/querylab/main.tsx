/** Entry point of querylab.html: the blog demonstrator for query-builder designs. */
import { createRoot } from 'react-dom/client';
import './querylab.css';
import { QueryLab } from './QueryLab';

createRoot(document.getElementById('root')!).render(<QueryLab />);
