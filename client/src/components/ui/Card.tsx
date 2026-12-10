import type { ComponentProps } from 'react';
import { cx } from '../../lib/cx';
import styles from './Card.module.css';

interface CardProps extends ComponentProps<'section'> {
  interactive?: boolean;
}

export function Card({ interactive = false, className, ...rest }: CardProps) {
  return (
    <section
      {...rest}
      data-glow={interactive ? '' : undefined}
      className={cx(styles.card, interactive && styles.interactive, className)}
    />
  );
}
