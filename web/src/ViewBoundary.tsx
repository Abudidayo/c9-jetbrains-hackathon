import { Component, type ReactNode } from "react";

/** Keep navigation and the other views open if a view fails to render. */
interface ViewBoundaryProps {
  children: ReactNode;
  onRetry?: () => void;
  resetKey?: string;
}

export class ViewBoundary extends Component<ViewBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: ViewBoundaryProps) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <p className="form-notice form-error" role="alert">
        This view couldn't open.{" "}
        <button type="button" className="text-link" onClick={() => {
          this.props.onRetry?.();
          this.setState({ failed: false });
        }}>Try again</button>
      </p>
    );
  }
}
