import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useEffect, type RefObject } from 'react';

gsap.registerPlugin(useGSAP);
// ScrollTrigger требует matchMedia — в jsdom (тесты) его нет, там анимации всё равно отключены.
if (typeof window.matchMedia === 'function') gsap.registerPlugin(ScrollTrigger);

export function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Мышь/трекпад с hover: магниты и «подсветка за курсором» на тач-экранах не нужны. */
export function hasFinePointer(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
  );
}

/** Слабое устройство или экономия трафика — тяжёлые фоновые эффекты не включаем. */
export function isLowPower(): boolean {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  return (
    nav.connection?.saveData === true ||
    (nav.hardwareConcurrency > 0 && nav.hardwareConcurrency < 4) ||
    (nav.deviceMemory !== undefined && nav.deviceMemory < 4)
  );
}

export function useReveal(
  scope: RefObject<HTMLElement | null>,
  selector: string,
  dependencies: readonly unknown[] = [],
): void {
  useGSAP(
    () => {
      if (prefersReducedMotion()) return;
      const targets = scope.current?.querySelectorAll(selector);
      if (!targets?.length) return;
      gsap.from(targets, {
        opacity: 0,
        y: 18,
        duration: 0.5,
        ease: 'power3.out',
        stagger: 0.07,
        clearProps: 'opacity,transform',
      });
    },
    { scope, dependencies: [...dependencies] },
  );
}

/** Появление элементов при прокрутке до них (ScrollTrigger), каскадом внутри одной группы. */
export function useScrollReveal(
  scope: RefObject<HTMLElement | null>,
  selector: string,
  dependencies: readonly unknown[] = [],
): void {
  useGSAP(
    () => {
      if (prefersReducedMotion()) return;
      const targets = scope.current?.querySelectorAll(selector);
      if (!targets?.length) return;
      gsap.set(targets, { opacity: 0, y: 28 });
      ScrollTrigger.batch(targets, {
        start: 'top 88%',
        once: true,
        onEnter: (batch) =>
          gsap.to(batch, {
            opacity: 1,
            y: 0,
            duration: 0.7,
            ease: 'power3.out',
            stagger: 0.1,
            clearProps: 'opacity,transform',
          }),
      });
    },
    { scope, dependencies: [...dependencies] },
  );
}

/** Тонкая полоса прогресса прокрутки страницы. Анимируется только transform. */
export function useScrollProgress(bar: RefObject<HTMLElement | null>): void {
  useGSAP(() => {
    const el = bar.current;
    if (!el || prefersReducedMotion()) return;
    gsap.set(el, { scaleX: 0, transformOrigin: '0 50%' });
    gsap.to(el, {
      scaleX: 1,
      ease: 'none',
      scrollTrigger: {
        trigger: document.documentElement,
        start: 'top top',
        end: 'max',
        scrub: 0.2,
      },
    });
  });
}

const MAGNET_STRENGTH = 0.28;

/**
 * Один делегированный обработчик на весь документ:
 *  - `[data-magnetic]` слегка тянется к курсору;
 *  - `[data-glow]` получает CSS-переменные --mx/--my для подсветки за курсором.
 * Не работает на тач-экранах и при prefers-reduced-motion.
 */
export function usePointerEffects(): void {
  useEffect(() => {
    if (prefersReducedMotion() || !hasFinePointer()) return;
    let magnet: HTMLElement | null = null;

    const release = (el: HTMLElement | null) => {
      if (!el) return;
      gsap.to(el, {
        x: 0,
        y: 0,
        duration: 0.6,
        ease: 'elastic.out(1, 0.45)',
        overwrite: true,
        clearProps: 'transform',
      });
    };

    const onMove = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const glow = target?.closest<HTMLElement>('[data-glow]');
      if (glow) {
        const rect = glow.getBoundingClientRect();
        glow.style.setProperty('--mx', `${event.clientX - rect.left}px`);
        glow.style.setProperty('--my', `${event.clientY - rect.top}px`);
      }

      const next = target?.closest<HTMLElement>('[data-magnetic]') ?? null;
      if (next !== magnet) {
        release(magnet);
        magnet = next;
      }
      if (magnet && !magnet.hasAttribute('disabled')) {
        const rect = magnet.getBoundingClientRect();
        const dx = event.clientX - (rect.left + rect.width / 2);
        const dy = event.clientY - (rect.top + rect.height / 2);
        gsap.to(magnet, {
          x: dx * MAGNET_STRENGTH,
          y: dy * MAGNET_STRENGTH,
          duration: 0.3,
          ease: 'power3.out',
          overwrite: true,
        });
      }
    };

    const onLeave = () => {
      release(magnet);
      magnet = null;
    };

    document.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      release(magnet);
    };
  }, []);
}

/**
 * Круговое раскрытие новой темы из точки клика (View Transitions API).
 * Без поддержки или при reduced-motion — просто применяет изменение.
 */
export function withThemeTransition(origin: { x: number; y: number }, apply: () => void): void {
  const doc = document as Document & {
    startViewTransition?: (callback: () => void) => { ready: Promise<void> };
  };
  if (prefersReducedMotion() || typeof doc.startViewTransition !== 'function') {
    apply();
    return;
  }
  const radius = Math.hypot(
    Math.max(origin.x, window.innerWidth - origin.x),
    Math.max(origin.y, window.innerHeight - origin.y),
  );
  const transition = doc.startViewTransition(apply);
  transition.ready
    .then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${origin.x}px ${origin.y}px)`,
            `circle(${radius}px at ${origin.x}px ${origin.y}px)`,
          ],
        },
        {
          duration: 650,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    .catch(() => undefined);
}

export { gsap, ScrollTrigger, useGSAP };
