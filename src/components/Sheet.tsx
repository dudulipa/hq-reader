import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/** Painel inferior estilo iOS com borda sutil e área segura. */
export function Sheet({ title, onClose, children }: { title?: string; onClose(): void; children: ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-[2px] sm:items-center"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-2xl border border-white/[0.08] bg-[var(--bg-surface-1)] pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-9 rounded-full bg-white/20 sm:hidden" />
        {title && (
          <h3 className="truncate border-b border-white/[0.06] px-5 pb-3 pt-3.5 text-[15px] font-semibold text-[var(--text-primary)]">
            {title}
          </h3>
        )}
        <div className="px-2 pt-2">{children}</div>
      </div>
    </div>
  )
}

export function SheetItem({
  icon,
  label,
  danger,
  onClick
}: {
  icon: IconName
  label: string
  danger?: boolean
  onClick(): void
}) {
  return (
    <button
      onClick={onClick}
      className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] transition-colors active:bg-white/10 ${
        danger ? 'text-red-400' : 'text-[var(--text-primary)]'
      }`}
    >
      <Icon name={icon} size={20} className={danger ? 'text-red-400' : 'text-[var(--text-secondary)]'} />
      <span>{label}</span>
    </button>
  )
}
