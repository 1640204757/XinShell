import React from 'react'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: 'xs' | 'sm' | 'md'
}

const variantMap: Record<Variant, string> = {
  primary:
    'bg-[var(--xs-accent)] hover:bg-[var(--xs-accent-hover)] text-white font-medium border border-transparent',
  secondary:
    'bg-[var(--xs-input-bg)] hover:bg-[var(--xs-hover)] text-[var(--xs-text)] border border-[var(--xs-border-strong)]',
  ghost:
    'bg-transparent hover:bg-[var(--xs-hover)] text-[var(--xs-text-sub)] hover:text-[var(--xs-text)] border border-transparent',
  danger:
    'bg-[var(--xs-error)] hover:opacity-90 text-white font-medium border border-transparent',
}

const sizeMap = {
  xs: 'h-6 px-2 text-xs rounded-[4px] gap-1',
  sm: 'h-7 px-2.5 text-xs rounded-[5px] gap-1.5',
  md: 'h-8 px-3.5 text-[13px] rounded-[5px] gap-1.5',
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'sm',
  className = '',
  children,
  ...rest
}) => (
  <button
    type="button"
    className={`inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-1 focus-visible:outline-[var(--xs-accent)] ${variantMap[variant]} ${sizeMap[size]} ${className}`}
    {...rest}
  >
    {children}
  </button>
)
