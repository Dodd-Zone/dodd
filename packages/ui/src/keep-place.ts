import { Component, type ReactNode, type RefObject } from 'react';

interface Place { items: NodeListOf<Element>; at: number; y: number }

/** Keeps what stands at the top of a box that scrolls where it is, while other `items` (a selector) come or go above it. Not every browser does. */
export class KeepPlace extends Component<{ box: RefObject<HTMLElement | null>; items: string; children: ReactNode }> {
  private yOf(item: Element): number { return item.getBoundingClientRect().top - (this.props.box.current?.getBoundingClientRect().top ?? 0); }

  override getSnapshotBeforeUpdate(): Place | null {
    const items = this.props.box.current?.querySelectorAll(this.props.items);
    if (!items?.length) return null;
    let [from, to] = [0, items.length - 1];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (this.yOf(items[middle]) + items[middle].clientHeight > 0) to = middle;
      else from = middle + 1;
    }
    return { items, at: from, y: this.yOf(items[from]) };
  }

  override componentDidUpdate(_props: unknown, _state: unknown, place: Place | null): void {
    const box = this.props.box.current;
    if (!box || !place) return;
    const { items, at, y } = place;
    let left = at;
    while (left < items.length && !items[left].isConnected) left += 1;
    const item = items[left];
    // One that is gone gives its place to the next. Where that is the first there is now, the box begins with it.
    const moved = left === at ? this.yOf(item) - y : !item || item === box.querySelector(this.props.items) ? -box.scrollTop : this.yOf(item) - Math.max(0, y);
    if (moved) box.scrollTop += moved;
  }

  override render(): ReactNode { return this.props.children; }
}
