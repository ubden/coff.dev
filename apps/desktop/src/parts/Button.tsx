import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName;
  /** plain: only the icon, the label is read out and shown as a tip. */
  look?: 'plain' | 'soft' | 'main';
  label: string;
  children?: ReactNode;
}

export function Button({ icon, look = 'soft', label, children, className = '', ...rest }: Props) {
  const plain = look === 'plain';
  return (
    <button type="button" className={`button ${look} ${className}`} {...(plain ? { 'aria-label': label, title: label } : {})} {...rest}>
      {icon && <Icon name={icon} />}
      {!plain && <span>{label}</span>}
      {children}
    </button>
  );
}
