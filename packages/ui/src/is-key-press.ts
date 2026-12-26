/**
 * Whether a click comes from a key, a screen reader or code, and not from a pointer. Its `detail` alone does not tell: it is 0 then, but
 * Firefox says 1 for Enter on a link. No pointer made that click, and its `pointerType` says so in every browser.
 */
export const isKeyPress = (click: MouseEvent): boolean => click.detail === 0 || (click as Partial<PointerEvent>).pointerType === '';
