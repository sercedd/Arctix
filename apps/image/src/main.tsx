import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/anton';
import '@fontsource/bebas-neue';
import '@fontsource/luckiest-guy';
import '@fontsource/montserrat/400.css';
import '@fontsource/montserrat/700.css';
import '@fontsource/montserrat/900.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/800.css';
import './styles.css';
import { App } from './ui/App';
import { editor } from './store';
import { TEMPLATES } from './presets';

// Start on a template so the canvas isn't empty on first launch.
const first = TEMPLATES.find((t) => t.id === 'bigtitle')!.make(1280, 720);
editor.load({ name: 'Untitled', designs: [first], active: first.id, fonts: [] });

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
