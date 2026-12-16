import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ControllerFamily } from '../core/inputLogic';
import { InputManager } from '../core/InputManager';
import { Haptics } from '../core/haptics';
import { browserStorage, loadLook, lookVibration } from '../core/lookSettings';

/**
 * True when the browser currently counts the page as user-activated, so audio may start. Gamepad
 * presses are not an activation in every browser; where the API is missing we report false and leave
 * audio to the click / key listeners.
 */
export function audioActivationActive(): boolean {
  try {
    return typeof navigator !== 'undefined' && (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive === true;
  } catch {
    return false;
  }
}

/**
 * The title menu uses the same semantic menu actions as Settings, including phone controllers.
 * `onPadAction` runs for every controller menu action (not keyboard), before it is handled.
 */
export function useTitleControls(root: RefObject<HTMLDivElement | null>, onBack?: () => void, onPadAction?: () => void) {
  const [controller, setController] = useState<ControllerFamily | null>(null);
  // A confirm can be the very first controller event, before React renders
  // the legend. Hand off only the device that actually selected Play.
  const activatedBy = useRef<ControllerFamily | undefined>(undefined);
  const back = useRef(onBack);
  back.current = onBack;
  const padAction = useRef(onPadAction);
  padAction.current = onPadAction;
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const input = new InputManager();
    const confirm = (button: HTMLElement) => {
      if (button.tagName !== 'BUTTON') return;
      activatedBy.current = input.padFamily;
      try { button.click(); } finally { activatedBy.current = undefined; }
    };
    input.attach(element);
    input.setUiOpen(true);
    input.latchHeldGamepad();
    // The same light tick as the in-game menus, honouring the saved vibration preference.
    const haptics = new Haptics(() => input.activeGamepad());
    haptics.enabled = lookVibration(loadLook(browserStorage()));
    input.onUiFeedback = () => {
      haptics.uiTick();
      padAction.current?.();
    };
    const unsubscribe = input.subscribe(() => setController(input.lastDevice === 'gamepad' ? input.padFamily : null));
    const stop = input.onUi((action) => {
      if (action === 'UI_BACK') { back.current?.(); return; }
      const horizontal = action === 'UI_LEFT' || action === 'UI_RIGHT';
      const pin = document.activeElement?.hasAttribute('data-map-pin');
      const controls = [...element.querySelectorAll<HTMLButtonElement | HTMLInputElement>(horizontal && pin ? '[data-map-pin]:not(:disabled)' : 'button:not(:disabled), input:not(:disabled)')];
      if (!controls.length) return;
      // A fresh pad should land on the invited island or a play action, even
      // when an older save list extends beyond the bottom of the screen.
      const current = controls.indexOf(document.activeElement as HTMLButtonElement | HTMLInputElement);
      const first = element.querySelector<HTMLButtonElement>('[data-play]:not(:disabled)') ?? controls[0];
      if (current === -1 && (action === 'UI_UP' || action === 'UI_DOWN' || action === 'UI_CONFIRM')) {
        first.focus();
        if (action === 'UI_CONFIRM') confirm(first);
        return;
      }
      if (action === 'UI_UP' || action === 'UI_DOWN' || (horizontal && pin)) {
        const next = current < 0 ? 0 : (current + (action === 'UI_UP' || action === 'UI_LEFT' ? -1 : 1) + controls.length) % controls.length;
        controls[next].focus();
        controls[next].scrollIntoView({ block: 'nearest' });
      } else if (action === 'UI_CONFIRM') {
        const selected = controls[Math.max(current, 0)];
        selected.focus();
        confirm(selected);
      }
    });
    let frame: number;
    const poll = () => { input.poll(1 / 60); frame = requestAnimationFrame(poll); };
    frame = requestAnimationFrame(poll);
    return () => { cancelAnimationFrame(frame); stop(); unsubscribe(); input.detach(); };
  }, [root]);
  return { controller, activatedBy };
}
