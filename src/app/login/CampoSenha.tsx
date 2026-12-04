'use client'

// Campo de senha do login com o botão de olho (mostrar/esconder), como no
// TutorBird. O `name`, o `type` inicial e o `autocomplete` são os de sempre:
// a server action lê `password` do FormData e nada disso muda com o olho.
import { Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'

export function CampoSenha() {
  const [visivel, setVisivel] = useState(false)
  return (
    <div className="relative">
      <label htmlFor="password" className="sr-only">
        Senha
      </label>
      <input
        id="password"
        name="password"
        type={visivel ? 'text' : 'password'}
        required
        autoComplete="current-password"
        placeholder="Senha"
        className="pta-campo pr-12"
      />
      <button
        type="button"
        onClick={() => setVisivel((v) => !v)}
        aria-pressed={visivel}
        aria-label={visivel ? 'Esconder senha' : 'Mostrar senha'}
        className="absolute top-1.5 right-1.5 grid size-9 place-items-center rounded text-[var(--pta-placeholder)] hover:text-[var(--pta-texto)]"
      >
        {visivel ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </div>
  )
}
