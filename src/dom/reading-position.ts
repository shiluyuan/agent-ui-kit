// A host can put the timeline in its own scroll pane or in the page.
export function rememberPosition(root: HTMLElement) {
  const doc = root.ownerDocument;
  let pane: HTMLElement | null = root;
  while (pane && !/^(auto|scroll|overlay)$/.test(getComputedStyle(pane).overflowY))
    pane = pane.parentElement;
  const scroll = pane ?? doc.scrollingElement;
  if (!scroll) return;
  const top = pane ? pane.getBoundingClientRect().top + pane.clientTop : 0;
  const bottom = top + (pane ? pane.clientHeight : doc.documentElement.clientHeight);
  // Rows are in visual order. Skip history above the viewport without measuring each row.
  const children = root.children;
  let low = 0, high = children.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (children[mid].getBoundingClientRect().bottom <= top) low = mid + 1;
    else high = mid;
  }
  const anchors: { el: Element; y: number }[] = [];
  for (let i = low; i < children.length; i++) {
    const el = children[i];
    const rect = el.getBoundingClientRect();
    if (rect.top >= bottom) break;
    if (rect.height && !el.matches("button")) anchors.push({ el, y: rect.top });
  }
  return () => {
    const surviving = anchors.filter(({ el }) => el.parentElement === root);
    // Old prompts may precede the page boundary and remain above newly inserted rows.
    const anchor = surviving.find(({ el }) => !el.matches('[data-kind="approval"], [data-kind="interaction"]')) ?? surviving[0];
    if (anchor) scroll.scrollTop += anchor.el.getBoundingClientRect().top - anchor.y;
  };
}
