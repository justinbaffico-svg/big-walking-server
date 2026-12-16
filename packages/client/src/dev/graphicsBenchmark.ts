if (!import.meta.env.DEV) throw new Error('Graphics measurements are dev only');
const frame = document.querySelector<HTMLIFrameElement>('#game')!;
const status = document.querySelector<HTMLElement>('#status')!;
const output = document.querySelector<HTMLElement>('#results')!;
const button = document.querySelector<HTMLButtonElement>('#start')!;
const sites = ['spawn', 'hub', 'red-tower', 'glean-hq', '11-blue-signal', '14-two-cliff-relay', '16-singing-booths', '17-golden-head-course'];
const baseline = new URLSearchParams(location.search).has('baseline');
const params = new URLSearchParams(location.search);
let serial = 0;
function response(type: string, id?: number): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { window.removeEventListener('message', listener); reject(new Error(`Timed out: ${type}`)); }, 65000);
    const listener = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.data.type !== type || (id !== undefined && e.data.id !== id)) return;
      clearTimeout(timer); window.removeEventListener('message', listener); resolve(e.data);
    };
    window.addEventListener('message', listener);
  });
}
button.onclick = async () => {
  button.disabled = true;
  const rows: unknown[] = [];
  try {
    for (const mode of [{ name: 'desktop', width: 1280, height: 720 }, { name: 'mobile-emulation', width: 844, height: 390 }]) {
      if (params.get('device') === 'mobile' && mode.name !== 'mobile-emulation') continue;
      status.textContent = `Loading ${mode.name}`;
      frame.style.width = `${mode.width}px`; frame.style.height = `${mode.height}px`;
      const ready = response('graphics-ready');
      frame.src = `${baseline ? 'http://127.0.0.1:5174' : location.origin}/graphics-benchmark-game.html?autostart=1&bots=0${mode.name === 'mobile-emulation' ? '&mobile=1' : ''}`;
      const ack = await ready;
      if (ack.error) throw new Error(ack.error);
      for (const site of sites) for (const quality of baseline ? ['main'] : ['low', 'medium', 'high', 'auto']) {
        if (params.has('only') && quality !== params.get('only')) continue;
        status.textContent = `${mode.name} · ${site} · ${quality} (${rows.length} finished)`;
        const id = ++serial;
        const pending = response('graphics-result', id);
        frame.contentWindow!.postMessage({ type: 'graphics-measure', id, site, quality }, '*');
        rows.push({ mode: mode.name, ...(await pending) });
        output.textContent = JSON.stringify(rows, null, 2);
      }
    }
    status.textContent = `Complete: ${rows.length} measurements`;
  } catch (error) { status.textContent = `Stopped: ${String(error)} (${rows.length} finished)`; }
  finally { button.disabled = false; frame.src = 'about:blank'; }
};
if (new URLSearchParams(location.search).has('run')) button.click();
