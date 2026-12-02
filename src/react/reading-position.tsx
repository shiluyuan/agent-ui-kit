import { Component, createRef, type ReactNode } from "react";
import { rememberPosition } from "../dom/reading-position.js";

type Props = { children: ReactNode; label: string; paged: boolean };
export class TimelineSection extends Component<Props> {
  private element = createRef<HTMLElement>();
  getSnapshotBeforeUpdate() {
    if (this.props.paged && this.element.current) return rememberPosition(this.element.current) ?? null;
    return null;
  }
  componentDidUpdate(_prev: Props, _state: unknown, restore?: (() => void) | null) {
    restore?.();
  }
  render() {
    return <section ref={this.element} className="auk-conversation" aria-label={this.props.label}>
      {this.props.children}
    </section>;
  }
}
