import { cn } from '@/lib/utils'
import type { RegraDaSenha } from '@/lib/auth/senha'

/**
 * As regras da senha, logo abaixo do campo, marcando verde enquanto a pessoa
 * digita. Fica sempre visível -- não é mensagem de erro, é instrução.
 */
export function RegrasDaSenha({ regras }: { regras: RegraDaSenha[] }) {
  return (
    <ul className="flex flex-col gap-1 mt-0.5" aria-label="Regras da senha">
      {regras.map((r) => (
        <li
          key={r.texto}
          className={cn(
            'flex items-center gap-2 text-xs transition-colors',
            r.ok ? 'text-[#00ff87]' : 'text-gray-500'
          )}
        >
          <span aria-hidden="true" className="w-3 text-center">{r.ok ? '✓' : '•'}</span>
          {/* Quem usa leitor de tela não vê a cor nem o símbolo. */}
          <span className="sr-only">{r.ok ? 'pronto:' : 'falta:'}</span>
          {r.texto}
        </li>
      ))}
    </ul>
  )
}
