import { guestMode } from './lib/guest'
import { GuestGate, takeKey } from './ui/Guests'
import '@fontsource/barlow/latin-400.css'
import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import ErrorBoundary from './ui/ErrorBoundary'
import './styles.css'

const app = (
    <StrictMode>
        <ErrorBoundary>
            <App />
        </ErrorBoundary>
    </StrictMode>
)
createRoot(document.getElementById('root')!).render(
    guestMode ? <GuestGate initialKey={takeKey()}>{app}</GuestGate> : app,
)
