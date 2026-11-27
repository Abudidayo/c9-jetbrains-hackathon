import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  layerId: string;
  children: ReactNode;
}

/** One layer failing to render must not blank the board: it is dropped and reported, the others keep drawing. */
export class LayerBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(
      `Board layer "${this.props.layerId}" failed to render and was removed.`,
      error,
      info.componentStack,
    );
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
