import { useEffect, useRef, type ReactNode } from 'react';
import { gsap, isLowPower, prefersReducedMotion, useGSAP } from '../../lib/motion';
import styles from './CatalogHero.module.css';

const WORDS = ['сведение', 'мастеринг', 'запись вокала', 'монтаж'];

/**
 * Живой фон каталога: несколько синусоид, которые отклоняются от курсора.
 * Рисуется на canvas через gsap.ticker; отключается при reduced-motion и на слабых
 * устройствах, ставится на паузу, когда блок не виден или вкладка скрыта.
 */
export function WaveCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || prefersReducedMotion() || isLowPower()) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let visible = true;
    const pointer = { x: -1, y: 0.5, power: 0 };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const css = getComputedStyle(document.documentElement);
    const LINES = 5;
    const draw = (time: number) => {
      if (!visible || width === 0) return;
      ctx.clearRect(0, 0, width, height);
      const stroke = css.getPropertyValue('--text').trim() || '#fff';
      for (let line = 0; line < LINES; line += 1) {
        ctx.beginPath();
        const phase = line * 0.9;
        const amp = height * (0.1 + line * 0.035);
        for (let x = 0; x <= width; x += 8) {
          const nx = x / width;
          let y =
            height / 2 +
            Math.sin(nx * 7 + time * 0.9 + phase) * amp * 0.6 +
            Math.sin(nx * 15 - time * 1.3 + phase) * amp * 0.28;
          const dist = Math.abs(nx - pointer.x);
          y += Math.exp(-dist * dist * 40) * pointer.power * (pointer.y - 0.5) * -height * 0.8;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = stroke;
        ctx.globalAlpha = 0.07 + line * 0.035;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    };

    const tick = (time: number) => draw(time);
    gsap.ticker.add(tick);

    const onMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = (event.clientX - rect.left) / rect.width;
      pointer.y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      gsap.to(pointer, { power: 1, duration: 0.4, overwrite: 'auto' });
    };
    const onLeave = () => {
      gsap.to(pointer, { power: 0, duration: 1.2, ease: 'power2.out', overwrite: 'auto' });
    };
    const host = canvas.parentElement ?? canvas;
    host.addEventListener('pointermove', onMove, { passive: true });
    host.addEventListener('pointerleave', onLeave);

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
    });
    observer.observe(canvas);
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);

    return () => {
      gsap.ticker.remove(tick);
      gsap.killTweensOf(pointer);
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      observer.disconnect();
      resizeObserver.disconnect();
    };
  }, []);

  return <canvas ref={ref} className={styles.canvas} aria-hidden="true" />;
}

/** Сменяющееся слово-акцент: декоративное, скрыто от скринридеров. */
export function RotatingWord() {
  const ref = useRef<HTMLSpanElement>(null);

  useGSAP(
    () => {
      const el = ref.current;
      if (!el || prefersReducedMotion()) return;
      let index = 0;
      const timeline = gsap.timeline({ repeat: -1, delay: 1.6 });
      const step = () => {
        index = (index + 1) % WORDS.length;
        el.textContent = WORDS[index] ?? '';
      };
      timeline
        .to(el, { yPercent: -60, opacity: 0, duration: 0.35, ease: 'power2.in' })
        .call(step)
        .fromTo(
          el,
          { yPercent: 60, opacity: 0 },
          { yPercent: 0, opacity: 1, duration: 0.5, ease: 'power3.out' },
        )
        .to({}, { duration: 1.8 });
    },
    { scope: ref },
  );

  return (
    <span className={styles.word} ref={ref}>
      {WORDS[0]}
    </span>
  );
}

export function CatalogHero({ children }: { children: ReactNode }) {
  return (
    <div className={styles.hero}>
      <WaveCanvas />
      <div className={styles.content}>
        <p className={styles.eyebrow} aria-hidden="true">
          Mixback · <RotatingWord />
        </p>
        {children}
      </div>
    </div>
  );
}
