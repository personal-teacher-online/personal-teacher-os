'use client'

// Campo de senha do login com o botão de olho (mostrar/esconder), como no
// TutorBird. O `name`, o `type` inicial e o `autocomplete` são os de sempre:
// a server action lê `password` do FormData e nada disso muda com o olho.
import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export function CampoSenha() {
  const [visivel, setVisivel] = useState(false)
  const campo = useRef<HTMLInputElement>(null)

  // Ao enviar, a senha volta a `password`: o gerenciador de senhas só oferece
  // salvar campo de senha, e depois de um erro (mesma rota, só o searchParams
  // muda) este componente não remonta. O FormData já saiu com o valor.
  useEffect(() => {
    const form = campo.current?.form
    if (!form) return
    const esconder = () => setVisivel(false)
    form.addEventListener('submit', esconder)
    return () => form.removeEventListener('submit', esconder)
  }, [])

  return (
    <div className="relative">
      <label htmlFor="password" className="sr-only">
        Senha
      </label>
      <input
        ref={campo}
        id="password"
        name="password"
        type={visivel ? 'text' : 'password'}
        required
        autoComplete="current-password"
        placeholder="Senha"
        className="pta-campo pta-campo-com-olho"
      />
      <button
        type="button"
        onClick={() => setVisivel((v) => !v)}
        aria-pressed={visivel}
        aria-label="Mostrar senha"
        className="pta-olho"
      >
        {visivel ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </div>
  )
}
