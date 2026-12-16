/** Dev-only visible QA controls: exercise the real InputManager poll loop with a standard pad. */
if (!import.meta.env.DEV) throw new Error('Checkpoint review is dev only');
const w = window as unknown as { reviewPad: Gamepad; __game?: import('../game/Game').Game };
const panel = document.createElement('details');
panel.id = 'checkpoint-review';
panel.style.cssText = 'position:fixed;left:6px;top:6px;z-index:99999;max-width:480px;background:#fff8e7;color:#172f43;padding:6px;border:1px solid #172f43;font:12px monospace;max-height:50vh;overflow:auto';
panel.innerHTML = '<summary>Browser QA controls</summary><p>Standard gamepad mock (hardware unverified)</p>';
for (const [name, index] of [['Pad up',12],['Pad down',13],['Pad left',14],['Pad right',15],['Pad confirm',0],['Pad back',1]] as const) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => {
    // Clicking the QA toolbar should preserve whichever game/menu control had focus.
    const target = focused;
    target?.focus();
    const button = w.reviewPad.buttons[index] as unknown as {pressed:boolean;touched:boolean;value:number};
    Object.assign(button, {pressed:true,touched:true,value:1});
    setTimeout(() => Object.assign(button, {pressed:false,touched:false,value:0}), 110);
  };
  panel.append(b);
}
const settings = document.createElement('button');
settings.textContent = 'Open game Settings';
settings.onclick = () => w.__game?.openSettings();
panel.append(settings);
const status = document.createElement('pre');
status.id = 'review-status';
status.style.cssText = 'white-space:pre-wrap;margin:4px 0';
panel.append(status);
let focused: HTMLElement | null = null;
document.addEventListener('focusin', (event) => {
  const target = event.target as HTMLElement;
  if (!panel.contains(target)) focused = target;
});
document.body.append(panel);
setInterval(() => {
  const game = w.__game;
  const focus = focused?.getAttribute('aria-label') ?? focused?.textContent?.slice(0,100) ?? '';
  const data = game ? { checkpoint: game.sim.checkpoint, crew: game.hud.crewSave, device: game.input.lastDevice,
    players: [...game.sim.players.values()].map(p=>({id:p.id,name:p.name,x:+p.x.toFixed(2),y:+p.y.toFixed(2),z:+p.z.toFixed(2),tp:p.tp})),
    solved: [...game.sim.puzzles.values()].filter(p=>p.solved).map(p=>p.plugin.id), focus } : {focus};
  status.textContent = JSON.stringify(data, null, 2);
}, 200);
