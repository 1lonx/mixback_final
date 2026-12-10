import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasFinePointer, isLowPower, prefersReducedMotion, withThemeTransition } from './motion';

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'startViewTransition');
});

describe('motion helpers', () => {
  it('без matchMedia считает, что движение нужно уменьшить', () => {
    expect(prefersReducedMotion()).toBe(true);
    expect(hasFinePointer()).toBe(false);
  });

  it('isLowPower распознаёт экономию трафика', () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, connection: { saveData: true } });
    expect(isLowPower()).toBe(true);
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    expect(isLowPower()).toBe(false);
  });

  it('withThemeTransition применяет изменение сразу, если нет View Transitions', () => {
    const apply = vi.fn();
    withThemeTransition({ x: 10, y: 10 }, apply);
    expect(apply).toHaveBeenCalledOnce();
  });

  it('withThemeTransition использует View Transitions, когда они доступны', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const start = vi.fn((callback: () => void) => {
      callback();
      return { ready: Promise.resolve() };
    });
    Object.assign(document, { startViewTransition: start });
    const apply = vi.fn();
    withThemeTransition({ x: 10, y: 10 }, apply);
    expect(start).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledOnce();
  });
});
