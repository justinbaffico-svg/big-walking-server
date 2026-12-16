import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as RPointerEvent } from 'react';
import type { Game, HudState } from '../game/Game';
import { showTouchControls, type ActionName } from '../core/inputLogic';

const ARM_GLYPH = { down: '↓', point: '↗', up: '↑', side: '↔' };
const PORTRAIT_PHONE = '(max-width: 600px) and (orientation: portrait)';
const subscribePortrait = (fn: () => void) => {
  const query = window.matchMedia(PORTRAIT_PHONE);
  query.addEventListener('change', fn);
  return () => query.removeEventListener('change', fn);
};
const isPortraitPhone = () => window.matchMedia(PORTRAIT_PHONE).matches;

/** All four input modes still belong to InputManager; phones play sideways. */
export function MobileHUD({ game }: { game: Game }) {
  const mode = useSyncExternalStore(
    (fn) => game.input.subscribe(fn),
    () => game.input.mode,
  );
  const hud = useSyncExternalStore(game.subscribeHud, game.getHud);
  const portrait = useSyncExternalStore(subscribePortrait, isPortraitPhone);
  const rotate = game.input.isTouchDevice && portrait && hud.ready;

  // Rotation owns input like Settings: cancel throws/poses and latch held pad buttons.
  // Keep Settings ownership when it opens or closes while the phone is upright.
  useEffect(() => {
    game.input.setUiOpen(rotate || hud.settings || hud.help);
  }, [game, rotate, hud.settings, hud.help]);

  if (!hud.ready || hud.settings || hud.help) return null;
  if (rotate) return (
    <div className="touch-rotate" role="status">
      <div aria-hidden="true">↻ ▭</div>
      <p>Turn your phone sideways</p>
      <span>Big Walking plays in landscape.</span>
    </div>
  );
  if (!showTouchControls(mode)) return null;

  // Unmount on controller takeover, Settings or rotation so pointer IDs cannot survive a hidden HUD.
  return <TouchControls game={game} hud={hud} />;
}

function TouchControls({ game, hud }: { game: Game; hud: HudState }) {
  const [more, setMore] = useState(false);
  const [stick, setStick] = useState<{ x: number; y: number; kx: number; ky: number } | null>(null);
  const stickId = useRef<number | null>(null);
  const lookId = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });
  const RADIUS = 60;
  const onStickDown = (e: RPointerEvent) => {
    if (stickId.current !== null) return;
    stickId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setStick({ x: e.clientX, y: e.clientY, kx: 0, ky: 0 });
  };
  const onStickMove = (e: RPointerEvent) => {
    if (e.pointerId !== stickId.current || !stick) return;
    let dx = e.clientX - stick.x;
    let dy = e.clientY - stick.y;
    const m = Math.hypot(dx, dy);
    if (m > RADIUS) {
      dx = (dx / m) * RADIUS;
      dy = (dy / m) * RADIUS;
    }
    setStick({ ...stick, kx: dx, ky: dy });
    game.input.setVirtualStick(dx / RADIUS, dy / RADIUS);
    if (m > RADIUS * 1.15) game.input.press('SPRINT', 'touch:stick');
    else game.input.release('SPRINT', 'touch:stick');
  };
  const onStickUp = (e: RPointerEvent) => {
    if (e.pointerId !== stickId.current) return;
    stickId.current = null;
    setStick(null);
    if (game.input.mode === 'touch') game.input.setVirtualStick(0, 0);
    game.input.release('SPRINT', 'touch:stick');
  };
  const onLookDown = (e: RPointerEvent) => {
    if (lookId.current !== null) return;
    lookId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    lookLast.current = { x: e.clientX, y: e.clientY };
  };
  const onLookMove = (e: RPointerEvent) => {
    if (e.pointerId !== lookId.current) return;
    game.input.addVirtualLook(e.clientX - lookLast.current.x, e.clientY - lookLast.current.y);
    lookLast.current = { x: e.clientX, y: e.clientY };
  };
  const onLookUp = (e: RPointerEvent) => {
    if (e.pointerId === lookId.current) lookId.current = null;
  };

  return (
    <div className="mobile-hud">
      <div className="touch-left" aria-label="Move" onPointerDown={onStickDown} onPointerMove={onStickMove} onPointerUp={onStickUp} onPointerCancel={onStickUp} onLostPointerCapture={onStickUp}>
        {stick && (
          <div className="stick" style={{ left: stick.x - 70, top: stick.y - 70 }}>
            <div className="knob" style={{ transform: `translate(${stick.kx}px, ${stick.ky}px)` }} />
          </div>
        )}
        {!stick && <div className="stick-hint">move</div>}
      </div>
      <div className="touch-right" aria-label="Look" onPointerDown={onLookDown} onPointerMove={onLookMove} onPointerUp={onLookUp} onPointerCancel={onLookUp} onLostPointerCapture={onLookUp}>
        <div className="look-hint">look</div>
      </div>
      <div className="tbuttons" role="group" aria-label="Primary actions">
        {!hud.heavy && <TouchButton game={game} a="THROW" label="THROW" />}
        <TouchButton game={game} a="DROP" label="DROP" />
        <TouchButton game={game} a="INTERACT" label={!hud.blind && hud.focus && !hud.focus.hint ? hud.focus.verb.split(' ')[0].toUpperCase() : 'USE'} cls="use" />
        <TouchButton game={game} a="JUMP" label="JUMP" cls="jump" />
      </div>
      <div className="touch-arm right">
        <button className="tbtn arm" onPointerDown={(e) => { e.stopPropagation(); game.input.cycleVirtualArm('right'); }} aria-label={`Right arm: ${hud.rightArm}`}>R ARM {ARM_GLYPH[hud.rightArm]}</button>
      </div>
      <div className="touch-utilities">
        {more && <div id="touch-tools" className="touch-tools" role="group" aria-label="More touch actions">
          <TouchButton game={game} a="CROUCH" label="CROUCH" active={hud.crouching} />
          <TouchButton game={game} a="STACK_BRACE" label="BRACE" active={hud.bracing} />
          <TouchButton game={game} a="SIT" label="SIT" active={hud.sitting} />
          <TouchButton game={game} a="KICK" label="KICK" />
          <TouchButton game={game} a="LASER_AIM" label="POINT" active={hud.pointing} />
          <TouchButton game={game} a="BINOCULARS_ZOOM" label="ZOOM" active={hud.zoom} />
          {(['SIGNAL_1', 'SIGNAL_2', 'SIGNAL_3', 'SIGNAL_4'] as const).map((a, i) => (
            <TouchButton game={game} key={a} a={a} label={`${i + 1}✋`} />
          ))}
          <TouchButton game={game} a="FLARE" label="FLARE" />
          {hud.equipped && <TouchButton game={game} a="HOLSTER" label="STOW" />}
        </div>}
        <div className="touch-utility-bar">
          <button className="tbtn arm" onPointerDown={(e) => { e.stopPropagation(); game.input.cycleVirtualArm('left'); }} aria-label={`Left arm: ${hud.leftArm}`}>L ARM {ARM_GLYPH[hud.leftArm]}</button>
          <button className="tbtn" aria-label="More actions" aria-expanded={more} aria-controls="touch-tools" onClick={() => setMore(!more)}>{more ? 'CLOSE' : 'MORE'}</button>
          <button className="tbtn gear" aria-label="Settings" onClick={() => game.openSettings()}>⚙</button>
          <TouchButton game={game} a="HELP" label="?" />
          {hud.bots > 0 && <TouchButton game={game} a="BOT_ORDER" label="BOT" />}
        </div>
      </div>
      {hud.hasWalkie && <div className="touch-radio" role="group" aria-label="Walkie">
        <TouchButton game={game} a="WALKIE_PTT" label={`TALK ${hud.channel}`} active={hud.talking} />
        <TouchButton game={game} a="WALKIE_CHANNEL_NEXT" label="CH" />
      </div>}
    </div>
  );
}

// Stable component identity preserves pointer capture while the charge HUD rerenders.
function TouchButton({ game, a, label, cls = '', active = false }: { game: Game; a: ActionName; label: string; cls?: string; active?: boolean }) {
  const heldPointer = useRef<number | null>(null);
  useEffect(() => () => {
    // Closing More may remove a captured tool. Never cancel the new controller on takeover.
    if (heldPointer.current !== null && game.input.mode === 'touch') game.input.releaseAll();
  }, [game]);
  const cancel = () => {
    if (heldPointer.current === null) return;
    heldPointer.current = null;
    if (game.input.mode === 'touch') game.input.releaseAll();
  };
  return (
    <button
      className={`tbtn ${cls} ${active ? 'active' : ''}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (heldPointer.current !== null) return;
        heldPointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        game.input.virtualButton(a, true);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        if (heldPointer.current !== e.pointerId) return;
        heldPointer.current = null;
        if (game.input.mode === 'touch') game.input.virtualButton(a, false);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      {label}
    </button>
  );
}
