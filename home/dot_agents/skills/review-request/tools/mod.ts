// pr-review-inbox（mod）の判定コードを、node から読み込む入口。
import { registerHooks } from 'node:module'

// mod は './diff' のように拡張子なしで import する。node には `.ts` が要る。
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context)
      throw error
    }
  },
})

type Reviews = typeof import('../../../mods/pr-review-inbox/hooks/reviews')
type Posting = typeof import('../../../mods/pr-review-inbox/hooks/posting')
type Profile = typeof import('../../../mods/pr-review-inbox/hooks/profile')

const hooks = new URL('../../../mods/pr-review-inbox/hooks/', import.meta.url)

export const reviews: Reviews = await import(new URL('reviews.ts', hooks).href)
export const posting: Posting = await import(new URL('posting.ts', hooks).href)
export const profile: Profile = await import(new URL('profile.ts', hooks).href)
