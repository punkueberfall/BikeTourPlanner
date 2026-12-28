import { Component, type ErrorInfo, type ReactNode } from 'react'
import { privateKey } from '../lib/store'

interface State {
    failed: boolean
}

export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
    state: State = { failed: false }

    static getDerivedStateFromError(): State {
        return { failed: true }
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        console.error('BikeTourPlanner error:', error, info.componentStack)
    }

    render() {
        if (!this.state.failed) return this.props.children
        return (
            <main className="page wrap">
                <h1>Etwas ist schiefgelaufen</h1>
                <p>Die Ansicht konnte nicht geladen werden. Deine gespeicherten Touren bleiben erhalten.</p>
                <div className="buttons">
                    <button className="button primary" onClick={() => location.reload()}>
                        Neu laden
                    </button>
                    <button
                        className="button"
                        onClick={() => {
                            try {
                                localStorage.removeItem(privateKey('draft'))
                            } catch {
                                // ignore storage errors
                            }
                            location.hash = '#/'
                            location.reload()
                        }}
                    >
                        Entwurf zurücksetzen
                    </button>
                </div>
            </main>
        )
    }
}
