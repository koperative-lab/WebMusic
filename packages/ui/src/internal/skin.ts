import type {ControlSkin, SkinView} from '../skin';

/**
 * Give a control's root to a skin (DEC-101). The root is marked
 * `data-skinned`, so the presenter's stylesheet drops its own drawing's
 * chrome, and where the skin has a natural size it is written as
 * `--wui-skin-width` and `--wui-skin-height` with `data-skin-size`, for the
 * stylesheet to size the control by. The returned view takes all of that
 * back when it is destroyed.
 */
export function attachSkin(element: HTMLElement, skin: ControlSkin): SkinView {
  element.dataset.skinned = 'true';
  const width = skin.size?.width, height = skin.size?.height;
  const sized = typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0;
  if (sized) {
    element.dataset.skinSize = 'true';
    element.style.setProperty('--wui-skin-width', `${width}px`);
    element.style.setProperty('--wui-skin-height', `${height}px`);
  }
  const view = skin.mount(element);
  let destroyed = false;
  return {
    paint: frame => { if (!destroyed) view.paint(frame); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      view.destroy();
      delete element.dataset.skinned;
      delete element.dataset.skinSize;
      element.style.removeProperty('--wui-skin-width');
      element.style.removeProperty('--wui-skin-height');
    },
  };
}
