import { expect, it } from 'vitest'
import { abrirNavegador, contextoProfessora } from './harness'

// O formulário precisa funcionar sem recarregar a ficha à mão. O mesmo
// módulo pode já existir se a bancada foi usada em uma rodada anterior.
it('professora abre Alunos, personaliza o plano no celular e vê o que salvou', async () => {
  const browser = await abrirNavegador()
  try {
    const { page } = await contextoProfessora(browser, {
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    })
    page.setDefaultTimeout(8_000)
    await page.getByRole('link', { name: 'Alunos', exact: true }).click()
    await page.getByRole('link', { name: /Sabrina/ }).click()
    const gerar = page.getByRole('button', { name: 'Gerar plano do semestre' })
    const personalizar = page.getByRole('link', { name: 'Personalizar módulo 1', exact: true })
    await gerar.or(personalizar).first().waitFor()
    if (await gerar.isVisible()) await gerar.click()
    await personalizar.click()
    const tema = page.locator('textarea[name="theme"]:visible')
    const novo = (await tema.inputValue()) === 'Pedir informações no aeroporto'
      ? 'Confirmar o portão de embarque' : 'Pedir informações no aeroporto'
    await tema.fill(novo)
    await page.getByRole('button', { name: 'Salvar módulo' }).click()
    const salvo = page.getByText(`Tema: ${novo}`, { exact: true })
    await salvo.waitFor()
    expect(await tema.isVisible()).toBe(false)
    await page.reload()
    await salvo.waitFor()

    // Fechar com texto novo no campo pergunta antes, e o mesmo módulo reabre logo em seguida.
    const fechar = page.getByRole('button', { name: 'Fechar', exact: true })
    await personalizar.click()
    await tema.fill('Texto que ela desiste de salvar')
    await fechar.click()
    await page.getByRole('button', { name: 'Continuar escrevendo' }).click()
    expect(await tema.inputValue()).toBe('Texto que ela desiste de salvar')
    await fechar.click()
    await page.getByRole('button', { name: 'Descartar', exact: true }).click()
    await tema.waitFor({ state: 'hidden' })
    await personalizar.click()
    await tema.waitFor()
    expect(await tema.inputValue()).toBe(novo)
    await fechar.click()
    await tema.waitFor({ state: 'hidden' })

    // No fim da lista: fechar deixa a página onde estava, e salvar volta ao módulo salvo.
    const ultimo = page.getByRole('link', { name: /^Personalizar módulo/ }).last()
    const rolagem = () => page.evaluate(() => window.scrollY)
    const comFoco = () => ultimo.evaluate((a) => a === document.activeElement)
    await ultimo.scrollIntoViewIfNeeded()
    const onde = await rolagem()
    expect(onde).toBeGreaterThan(0)
    await ultimo.click()
    await tema.waitFor()
    await fechar.click()
    await page.waitForURL((u) => !u.search)
    expect(await rolagem()).toBe(onde)
    expect(await comFoco()).toBe(true)
    await ultimo.click()
    await tema.fill('Pedir a conta no restaurante')
    await page.getByRole('button', { name: 'Salvar módulo' }).click()
    await page.getByText('Módulo atualizado. ✓').waitFor()
    await tema.waitFor({ state: 'hidden' })
    const { y, height } = (await ultimo.boundingBox())!
    expect(y).toBeGreaterThan(0)
    expect(y + height).toBeLessThan(844)
    expect(await comFoco()).toBe(true)

    await page.getByRole('link', { name: /Seus alunos/ }).click()
    await page.getByRole('link', { name: /Sabrina.*Plano criado/ }).waitFor()
  } finally {
    await browser.close()
  }
})
