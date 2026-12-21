import { z } from 'zod'

export const writingSchema = z.object({ text: z.string().trim().min(1).max(2000).regex(/^[^\r\n]+$/) })
const figures = (text: string) => text.match(/[+−-]?[0-9]+(?:[.,:/-][0-9]+)*%?/g)?.join('|') ?? ''

export function verifyWriting(text: string, original?: string) {
  if (original !== undefined && figures(text) !== figures(original)) throw Error('Se ha descartado una propuesta que cambiaba cifras.')
  if (original === undefined && !/^Si [\p{Ll} ,]{12,320}\.$/u.test(text)) throw Error('La frase de cortesía no es válida.')
}
