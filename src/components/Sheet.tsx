import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/** Painel que sobe da parte de baixo da tela (padrão de menus no celular). */
export function Sheet({ title, onClose, children }: { title?: string; onClose(): void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-t-2xl bg-panel pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl ring-1 ring-white/10 sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-white/20 sm:hidden" />
        {title && <h3 className="truncate px-5 pb-1 pt-3 text-sm font-semibold text-neutral-300">{title}</h3>}
        <div className="px-2 pt-1">{children}</div>
      </div>
    </div>
  )
}

export function SheetItem({ icon, label, danger, onClick }: { icon: IconName; label: string; danger?: boolean; onClick(): void }) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] active:bg-white/10 ${
        danger ? 'text-red-400' : 'text-neutral-100'
      }`}
    >
      <Icon name={icon} size={20} />
      {label}
    </button>
  )
}
