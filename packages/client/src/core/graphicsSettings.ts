/** Browser-local visuals only; quality never changes collisions, puzzle rules or clue visibility. */
export const GRAPHICS_QUALITIES = ['low', 'medium', 'high'] as const;
export type GraphicsQuality = (typeof GRAPHICS_QUALITIES)[number];
export const GRAPHICS_PRESETS = ['auto', ...GRAPHICS_QUALITIES] as const;
export type GraphicsPreset = (typeof GRAPHICS_PRESETS)[number];
export type ShadowQuality = 'off' | 'low' | 'high';
export type SceneryDistance = 'near' | 'medium' | 'far';
export interface GraphicsSettings {
  quality: GraphicsPreset;
  autoResolution: boolean;
  pixelRatio: 'preset' | 0.75 | 1 | 1.5 | 2;
  shadows: 'preset' | ShadowQuality;
  grass: 'preset' | 'off' | GraphicsQuality;
  trees: 'preset' | GraphicsQuality;
  leafShadows: 'preset' | 'off' | 'on';
  distance: 'preset' | SceneryDistance;
  water: 'preset' | GraphicsQuality;
  showFps: boolean;
}
export interface GraphicsProfile {
  level: GraphicsQuality; pixelRatioCap: number; shadows: ShadowQuality;
  grass: 'off' | GraphicsQuality; trees: GraphicsQuality; leafShadows: boolean;
  distance: SceneryDistance; water: GraphicsQuality;
}
export const DEFAULT_GRAPHICS: Readonly<GraphicsSettings> = Object.freeze({
  quality: 'auto', autoResolution: true, pixelRatio: 'preset', shadows: 'preset', grass: 'preset',
  trees: 'preset', leafShadows: 'preset', distance: 'preset', water: 'preset', showFps: false,
});
// Keep the first graphics pass's key so existing Low/Medium/High preferences migrate in place.
export const GRAPHICS_STORAGE_KEY = 'bigwalk:graphics-settings:v1';
export const QUALITY_LABELS: Record<GraphicsPreset, string> = { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High' };

export const GRAPHICS_CHOICES = {
  quality: GRAPHICS_PRESETS, pixelRatio: ['preset', 0.75, 1, 1.5, 2],
  shadows: ['preset', 'off', 'low', 'high'], grass: ['preset', 'off', ...GRAPHICS_QUALITIES],
  trees: ['preset', ...GRAPHICS_QUALITIES], leafShadows: ['preset', 'off', 'on'],
  distance: ['preset', 'near', 'medium', 'far'], water: ['preset', ...GRAPHICS_QUALITIES],
} as const;
export type GraphicsChoice = keyof typeof GRAPHICS_CHOICES;

export function sanitizeGraphics(raw: unknown): GraphicsSettings {
  const s = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const result = { ...DEFAULT_GRAPHICS };
  for (const key of Object.keys(GRAPHICS_CHOICES) as GraphicsChoice[]) {
    if ((GRAPHICS_CHOICES[key] as readonly unknown[]).includes(s[key])) Object.assign(result, { [key]: s[key] });
  }
  for (const key of ['autoResolution', 'showFps'] as const) if (typeof s[key] === 'boolean') result[key] = s[key];
  return result;
}
export function loadGraphics(storage: Pick<Storage, 'getItem'> | null): GraphicsSettings {
  try { return sanitizeGraphics(JSON.parse(storage?.getItem(GRAPHICS_STORAGE_KEY) ?? 'null')); }
  catch { return { ...DEFAULT_GRAPHICS }; }
}
export function saveGraphics(storage: Pick<Storage, 'setItem'> | null, settings: GraphicsSettings): void {
  try { storage?.setItem(GRAPHICS_STORAGE_KEY, JSON.stringify(sanitizeGraphics(settings))); }
  catch { /* Changes still apply to this session when storage is blocked. */ }
}
export function stepGraphicsChoice<K extends GraphicsChoice>(key: K, value: GraphicsSettings[K], direction: -1 | 1, wrap = false): GraphicsSettings[K] {
  const choices: readonly unknown[] = GRAPHICS_CHOICES[key];
  const next = Math.max(0, choices.indexOf(value)) + direction;
  return choices[wrap ? (next + choices.length) % choices.length : Math.max(0, Math.min(choices.length - 1, next))] as GraphicsSettings[K];
}
export function stepGraphicsQuality(quality: GraphicsPreset, dir: -1 | 1): GraphicsPreset {
  return stepGraphicsChoice('quality', quality, dir);
}
export const initialAutoLevel = (mobile: boolean): GraphicsQuality => mobile ? 'low' : 'medium';
export function resolveGraphics(settings: GraphicsSettings, mobile: boolean, autoLevel = initialAutoLevel(mobile)): GraphicsProfile {
  const level = settings.quality === 'auto' ? autoLevel : settings.quality;
  return {
    level, pixelRatioCap: settings.pixelRatio === 'preset' ? {low: 1, medium: 1.5, high: mobile ? 1.5 : 2}[level] : settings.pixelRatio,
    shadows: settings.shadows === 'preset' ? {low: 'off', medium: 'low', high: 'high'}[level] as ShadowQuality : settings.shadows,
    grass: settings.grass === 'preset' ? level : settings.grass,
    trees: settings.trees === 'preset' ? level : settings.trees,
    leafShadows: settings.leafShadows === 'preset' ? level === 'high' : settings.leafShadows === 'on',
    distance: settings.distance === 'preset' ? {low: 'near', medium: 'medium', high: 'far'}[level] as SceneryDistance : settings.distance,
    water: settings.water === 'preset' ? level : settings.water,
  };
}
/** Shadows as the renderer applies them: 'dimmed' fades the sun's shadow out and stops the shadow pass. */
export type AppliedShadows = ShadowQuality | 'dimmed';
/**
 * Auto's downshift only dims shadows: really turning them off recompiles every lit program, a long stall
 * mid-play. Manual Off, and an Auto that started without shadows, still turn them off for real.
 */
export function appliedShadows(settings: GraphicsSettings, profile: GraphicsProfile, mobile: boolean): AppliedShadows {
  if (profile.shadows !== 'off' || settings.quality !== 'auto') return profile.shadows;
  return resolveGraphics(settings, mobile).shadows === 'off' ? 'off' : 'dimmed';
}
export function graphicsDprCeiling(quality: GraphicsPreset, nativeDpr: number, cap?: number): number {
  return Math.min(cap ?? { auto: 1.5, low: 1, medium: 1.5, high: 2 }[quality], Number.isFinite(nativeDpr) && nativeDpr > 0 ? nativeDpr : 1);
}
/** Trees never disappear from under a player; this range applies only to leaves/nuts. */
export const sceneryRange = (distance: SceneryDistance, viewingThroughLens = false): number => viewingThroughLens ? 1200 : {near: 100, medium: 180, far: 400}[distance];
export const fogMultiplier = (distance: SceneryDistance, viewingThroughLens = false): number => viewingThroughLens ? 1 : {near: 1.2, medium: 1.1, far: 1}[distance];
export const terrainSegments = (level: GraphicsQuality, mobile: boolean): number => ({low: mobile ? 140 : 180, medium: mobile ? 180 : 240, high: mobile ? 220 : 330}[level]);

export function grassBudget(quality: GraphicsQuality, mobile: boolean) {
  const budgets = {
    low: { radius: mobile ? 2 : 3, grass: mobile ? 45 : 70, ferns: mobile ? 6 : 8, flowers: 2, blades: 4, segments: 2, shadows: false, simpleLighting: true },
    medium: { radius: mobile ? 3 : 4, grass: mobile ? 70 : 120, ferns: mobile ? 10 : 18, flowers: mobile ? 3 : 5, blades: 6, segments: 3, shadows: false, simpleLighting: true },
    high: { radius: mobile ? 3 : 5, grass: mobile ? 90 : 190, ferns: mobile ? 14 : 28, flowers: mobile ? 4 : 8, blades: 9, segments: 4, shadows: true, simpleLighting: false },
  };
  return budgets[quality];
}

/** Two slow one-second windows lower resolution; manual presets may recover slowly, Auto never does. */
export class AdaptiveResolution {
  dpr = 1;
  private ceiling = 1;
  private automatic = true;
  private recovery = false;
  private config = '';
  private elapsed = 0;
  private frames = 0;
  private slow = 0;
  private fast = 0;
  private warmup = 2;
  configure(settings: GraphicsSettings, nativeDpr: number, mobile = false, autoLevel?: GraphicsQuality): void {
    const profile = resolveGraphics(settings, mobile, autoLevel);
    const ceiling = graphicsDprCeiling(settings.quality, nativeDpr, profile.pixelRatioCap);
    const config = `${settings.quality}:${settings.autoResolution}:${settings.pixelRatio}:${nativeDpr}`;
    if (config === this.config && ceiling === this.ceiling) return;
    // A downshift of Auto quality must not raise resolution that was already reduced.
    this.dpr = config === this.config ? Math.min(this.dpr, ceiling) : ceiling;
    this.config = config; this.ceiling = ceiling; this.automatic = settings.autoResolution;
    this.recovery = settings.quality !== 'auto'; this.suspend();
  }
  suspend(): void { this.elapsed = this.frames = this.slow = this.fast = 0; this.warmup = 2; }
  sample(dt: number, active = true): number {
    if (!active || !Number.isFinite(dt) || dt <= 0 || dt > 0.5) { this.suspend(); return this.dpr; }
    if (!this.automatic) return this.dpr;
    if (this.warmup > 0) { this.warmup -= dt; return this.dpr; }
    this.elapsed += dt; this.frames++;
    if (this.elapsed < 1) return this.dpr;
    const mean = this.elapsed / this.frames;
    this.slow = mean > 0.022 ? this.slow + 1 : 0;
    this.fast = mean < 0.018 ? this.fast + 1 : 0;
    this.elapsed = this.frames = 0;
    if (this.slow >= 2) {
      this.dpr = Math.max(Math.min(0.65, this.ceiling), Number((this.dpr - 0.15).toFixed(2)));
      this.slow = this.fast = 0;
    } else if (this.recovery && this.fast >= 8) {
      this.dpr = Math.min(this.ceiling, Number((this.dpr + 0.1).toFixed(2)));
      this.slow = this.fast = 0;
    }
    return this.dpr;
  }
}

/** Ten seconds of active frames after warmup; repeated observation can only lower the quality level. */
export class AutoQualityWatcher {
  private warmup = 2;
  private elapsed = 0;
  private frames = 0;
  reset(): void { this.warmup = 2; this.elapsed = this.frames = 0; }
  sample(dt: number, active: boolean, level: GraphicsQuality): GraphicsQuality | null {
    if (!active || !Number.isFinite(dt) || dt <= 0 || dt > 0.5) { this.reset(); return null; }
    if (this.warmup > 0) { this.warmup -= dt; return null; }
    this.elapsed += dt; this.frames++;
    if (this.elapsed < 10) return null;
    const fps = this.frames / this.elapsed;
    this.elapsed = this.frames = 0;
    return fps < 45 && level !== 'low' ? GRAPHICS_QUALITIES[GRAPHICS_QUALITIES.indexOf(level) - 1] : null;
  }
}
