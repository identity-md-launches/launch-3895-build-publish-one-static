import { createRoot } from 'react-dom/client';
import { loadConfig } from './chain/config.ts';
import { Engine } from './chain/engine.ts';
import { App } from './ui/App.tsx';
import './styles.css';

const engine = new Engine();
const config = loadConfig();
void config.then((result) => engine.configure(result.status === 'configured' ? result.deployment : null));

createRoot(document.getElementById('root')!).render(<App engine={engine} config={config} />);
