import { createRoot } from 'react-dom/client'
import './pdf/pdfWorker'
import './index.css'
import App from './App'

// Sem StrictMode: o histórico do botão Voltar (useBackLayer) não tolera efeitos executados em dobro.
createRoot(document.getElementById('root')!).render(<App />)
