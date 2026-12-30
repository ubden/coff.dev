import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { useText } from '../store.ts';
import { T } from '../texts.ts';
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

/** Puts text on the clipboard and says so for a moment. */
export function CopyButton({ label, words, plain }: { label: string; words: () => string; plain?: boolean }) {
  const text = useText();
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(words()).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  return <Button look={plain ? 'plain' : 'soft'} icon={copied ? 'good' : 'copy'} label={copied ? text(T.copied) : label} onClick={copy} />;
}
