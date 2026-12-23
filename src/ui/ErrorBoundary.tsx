import { TriangleAlert } from 'lucide-react';
import { Component, type ReactNode } from 'react';

/** Keeps the panels (and "Save project") usable when the 3D view crashes. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <div className="glass">
          <TriangleAlert />
          <strong>The 3D view stopped working</strong>
          <span>Your project is still open. Save it from the menu, then reload the view. ({this.state.error.message})</span>
          <button className="btn primary" onClick={() => this.setState({ error: null })}>Reload the view</button>
        </div>
      </div>
    );
  }
}
