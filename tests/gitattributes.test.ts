// O gitleaks da CI lê o diff do git: arquivo marcado `-diff` (ou `binary`) some da varredura de segredo.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { RAIZ } from './helpers/repo-temporario'

it('nenhum .gitattributes esconde arquivo do diff, nem os que ainda não existem', () => {
  const git = (args: string[]) => spawnSync('git', args, { cwd: RAIZ, encoding: 'utf8' })
  const arquivos = git(['ls-files', '-z', ':(glob)**/.gitattributes']).stdout.split('\0').filter(Boolean)
  expect(arquivos).toContain('.gitattributes')
  for (const arquivo of arquivos) {
    const texto = readFileSync(path.join(RAIZ, arquivo), 'utf8')
    const linhas = texto.split('\n').filter((l) => /(^|\s)(binary|-diff|!diff|diff=)(\s|$)/.test(l.replace(/#.*/, '')))
    expect(linhas, arquivo).toEqual([])
  }
})

it('nenhum arquivo do repositório está escondido do diff pelo .gitattributes', () => {
  const git = (args: string[], input?: string) => spawnSync('git', args, { cwd: RAIZ, encoding: 'utf8', input })
  const arquivos = git(['ls-files', '-z']).stdout
  // Trios: caminho, atributo, valor.
  const campos = git(['check-attr', '--stdin', '-z', 'diff'], arquivos).stdout.split('\0')
  expect(campos.length).toBeGreaterThan(3)
  const escondidos = campos.filter((_, i) => i % 3 === 0 && campos[i + 2] === 'unset')
  expect(escondidos).toEqual([])
})
