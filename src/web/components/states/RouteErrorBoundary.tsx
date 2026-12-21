import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { StatePanel } from './StatePanel';

/** The friendly "reload" panel, e.g. when a page's code can't load after a new version is deployed. */
export function PageLoadError() {
  return (
    <StatePanel
      tone="error"
      title="This page couldn't load"
      action={
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Reload
        </Button>
      }
    >
      Reload to get the latest version.
    </StatePanel>
  );
}

/** Last-resort router error element: the whole app failed, so centre the panel on the page. */
export function AppLoadError() {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <PageLoadError />
    </div>
  );
}

type Props = {
  children: ReactNode;
  /** The current path: moving to another page clears the error (the boundary itself may be reused). */
  resetKey: string;
};
type State = { failed: boolean; resetKey: string };

/** Catches a page that fails to load or render, inside the app shell so the navigation stays usable. */
export class RouteErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page failed to load', error, info.componentStack);
  }

  render() {
    return this.state.failed ? <PageLoadError /> : this.props.children;
  }
}
