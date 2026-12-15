import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from './errorLog';

interface Props {
  /** Shown in the error log, e.g. the tab's name. */
  name: string;
  children: ReactNode;
  /** Render nothing on a crash (for helpers that show no screen of their own). Still reported. */
  silent?: boolean;
  /** The whole app crashed, not one tab. */
  whole?: boolean;
}

interface State {
  error: Error | null;
}

/** Catches a crash in one tab, so the rest of the app keeps working: no white screen, and the admin hears of it. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void reportError(this.props.name, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.silent) return null;
    return (
      <section className="page">
        <div className="card" role="alert">
          <h2>Er ging iets mis</h2>
          <p>
            {this.props.whole ? 'De app liep vast.' : 'Dit scherm liep vast; de andere tabs werken gewoon.'} De fout is
            doorgegeven aan de beheerder.
          </p>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => window.location.reload()}>
              Opnieuw laden
            </button>
            <button type="button" className="btn" onClick={() => this.setState({ error: null })}>
              Opnieuw proberen
            </button>
          </div>
          <p className="muted small-print">{this.state.error.message}</p>
        </div>
      </section>
    );
  }
}
